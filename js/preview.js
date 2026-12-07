// プレビュー描画: marked → DOMPurify。チェックボックス操作・画像表示・[[リンク]]。
import { marked } from 'https://cdn.jsdelivr.net/npm/marked@12.0.2/lib/marked.esm.js';
import DOMPurify from 'https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.es.mjs';
import { resolveRelativePath, parseObsidianEmbed, collectTaskTexts, findTaskLines } from './md-utils.js';
import { toast } from './ui.js';

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic)$/i;
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// 相対パスの画像は src を付けず data-md-src に入れておく（ブラウザが相対 URL を勝手に取りに行かないように）
const renderer = new marked.Renderer();
renderer.image = (href, title, text) => {
  const alt = attr(text || '');
  const t = title ? ` title="${attr(title)}"` : '';
  if (/^https?:\/\//i.test(href || '')) return `<img src="${attr(href)}" alt="${alt}"${t}>`;
  return `<img data-md-src="${attr(href || '')}" alt="${alt}"${t}>`;
};
// チェックボックスは marked が作ったものだけを操作対象にする。描画ごとの nonce と通し番号を付ける
// （ノートに書かれた生の <input> は nonce を持たないので無効のまま）
let taskSeq = 0;
let renderNonce = '';
renderer.checkbox = (checked) => `<input type="checkbox"${checked ? ' checked' : ''} disabled data-md-task="${taskSeq++}" data-md-nonce="${renderNonce}"> `;
marked.use({ gfm: true, breaks: true, renderer });

const SANITIZE_OPTIONS = { FORBID_ATTR: ['id', 'name'], SANITIZE_NAMED_PROPS: true };
const TASK_DISABLED_NOTICE = 'このノートではプレビューのチェックボックスは使えません（編集画面で切り替えてください）';

/**
 * @param {object} o
 * @param {HTMLElement} o.el 描画先
 * @param {object} o.drive
 * @param {() => Promise<{rootId: string, folderId: string, names: string[]}>} o.getContext
 *   現在のノートのフォルダ情報（names はルートからそのフォルダまでのフォルダ名）
 * @param {(lineIndex: number, renderedSource: string) => void} o.onToggleTask タスクが押された（ソースの行番号と、描画に使ったソース）
 * @param {(entry) => void} o.onOpenNote [[リンク]] で見つかったノート
 * @param {object} o.meta createMetaCache の戻り値
 */
export function createPreview({ el, drive, getContext, onToggleTask, onOpenNote, meta }) {
  const urlCache = new Map(); // キー -> Promise<objectURL>
  let renderSeq = 0;
  let taskLines = []; // data-md-task の番号 -> ソースの行番号
  let taskSource = '';
  let tasksEnabled = false;
  let currentNonce = '';

  async function blobUrlFor(key, fileId) {
    if (!urlCache.has(key)) {
      urlCache.set(
        key,
        drive.readBlob(fileId).then((b) => URL.createObjectURL(b)),
      );
      urlCache.get(key).catch(() => urlCache.delete(key));
    }
    return urlCache.get(key);
  }

  /** 標準形式の相対パス画像 → objectURL（見つからなければ null） */
  async function resolveRelativeImage(ref, ctx) {
    const segs = resolveRelativePath(ctx.names, ref);
    if (!segs.length) return null;
    const key = `path:${ctx.rootId}/${segs.join('/')}`;
    if (urlCache.has(key)) return urlCache.get(key);
    let cur = ctx.rootId;
    for (let i = 0; i < segs.length; i++) {
      const last = i === segs.length - 1;
      const found = await drive.findChild(cur, segs[i], { folder: !last });
      if (!found) return null;
      cur = found.id;
    }
    return blobUrlFor(key, cur);
  }

  /** Obsidian 形式 ![[name]] → objectURL。ノートのフォルダ → その attachments → ルート → ルートの attachments */
  async function resolveEmbedImage(name, ctx) {
    const key = `embed:${ctx.folderId}/${name}`;
    if (urlCache.has(key)) return urlCache.get(key);
    const dirs = [ctx.folderId];
    if (ctx.rootId !== ctx.folderId) dirs.push(ctx.rootId);
    for (const dir of dirs) {
      const direct = await drive.findChild(dir, name);
      if (direct) return blobUrlFor(key, direct.id);
      const att = await drive.findChild(dir, 'attachments', { folder: true });
      if (att) {
        const inAtt = await drive.findChild(att.id, name);
        if (inAtt) return blobUrlFor(key, inAtt.id);
      }
    }
    return null;
  }

  function missing(text) {
    const span = document.createElement('span');
    span.className = 'img-missing';
    span.textContent = `画像が見つかりません: ${text}`;
    return span;
  }

  function embedImg(name, width) {
    const img = document.createElement('img');
    img.dataset.mdEmbed = name;
    img.alt = name;
    if (width) img.setAttribute('width', String(width));
    return img;
  }

  /** テキストノート内の ![[x]] / [[x]] を DOM に置き換える（code / pre / a の中は除く） */
  function transformWikiSyntax(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue.includes('[[')) return NodeFilter.FILTER_REJECT;
        for (let p = node.parentElement; p && p !== root; p = p.parentElement) {
          if (['CODE', 'PRE', 'A'].includes(p.tagName)) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    const re = /(!?)\[\[([^\[\]\n]+)\]\]/g;
    for (const node of nodes) {
      const text = node.nodeValue;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(text))) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const inner = m[2];
        const embed = m[1] ? parseObsidianEmbed(m[0]) : null;
        if (embed && IMAGE_EXT_RE.test(embed.name)) {
          frag.appendChild(embedImg(embed.name, embed.width));
        } else {
          const [targetRaw, alias] = inner.split('|');
          const target = targetRaw.split('#')[0].trim();
          const a = document.createElement('a');
          a.href = '#';
          a.className = 'wikilink';
          a.dataset.note = target;
          a.textContent = (alias || targetRaw).trim();
          frag.appendChild(a);
        }
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.replaceWith(frag);
    }
  }

  async function resolveImages(root, seq) {
    let ctx;
    try {
      ctx = await getContext();
    } catch {
      return;
    }
    const imgs = [...root.querySelectorAll('img[data-md-src], img[data-md-embed]')];
    await Promise.all(
      imgs.map(async (img) => {
        const isEmbed = img.hasAttribute('data-md-embed');
        const ref = isEmbed ? img.dataset.mdEmbed : img.dataset.mdSrc;
        try {
          const url = isEmbed ? await resolveEmbedImage(ref, ctx) : await resolveRelativeImage(ref, ctx);
          if (seq !== renderSeq) return;
          if (url) img.src = url;
          else img.replaceWith(missing(ref));
        } catch {
          if (seq === renderSeq) img.replaceWith(missing(ref));
        }
      }),
    );
  }

  function finishTasks(root) {
    root.querySelectorAll('input[type="checkbox"]').forEach((box) => {
      const idx = box.getAttribute('data-md-task');
      const ok = tasksEnabled && idx !== null && box.getAttribute('data-md-nonce') === currentNonce && taskLines[Number(idx)] !== undefined;
      if (ok) {
        box.removeAttribute('disabled');
        const li = box.closest('li');
        if (li) li.classList.add('task');
      } else {
        box.setAttribute('disabled', '');
        box.removeAttribute('data-md-task');
        box.removeAttribute('data-md-nonce');
      }
    });
  }

  function finishLinks(root) {
    root.querySelectorAll('a[href]').forEach((a) => {
      if (/^https?:\/\//i.test(a.getAttribute('href'))) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    });
  }

  /** ソースを描画する。スクロール位置は保つ */
  function render(source) {
    const seq = ++renderSeq;
    const scroll = el.scrollTop;
    const src = source || '';
    // トークンからタスクを集め、ソースの行に対応づける。対応づけられなければチェックボックスは全部無効
    const tokens = marked.lexer(src);
    const texts = collectTaskTexts(tokens);
    const lines = findTaskLines(src, texts);
    currentNonce = Math.random().toString(36).slice(2);
    renderNonce = currentNonce;
    taskSeq = 0;
    const html = marked.parser(tokens);
    const rendered = taskSeq;
    tasksEnabled = lines !== null && rendered === texts.length;
    taskLines = tasksEnabled ? lines : [];
    taskSource = src;
    el.innerHTML = DOMPurify.sanitize(html, SANITIZE_OPTIONS);
    transformWikiSyntax(el);
    finishTasks(el);
    finishLinks(el);
    if (!tasksEnabled && (texts.length || rendered)) {
      const note = document.createElement('div');
      note.className = 'preview-notice';
      note.textContent = TASK_DISABLED_NOTICE;
      el.prepend(note);
    }
    el.scrollTop = scroll;
    resolveImages(el, seq);
  }

  async function openWikilink(name) {
    if (!name) return;
    const file = /\.md$/i.test(name) ? name : `${name}.md`;
    try {
      const ctx = await getContext();
      let found = await drive.findChild(ctx.folderId, file);
      if (!found) {
        const list = await drive.findByName(file);
        for (const c of list) {
          const chain = await meta.chain(c.parents && c.parents[0], ctx.rootId);
          if (chain) {
            found = c;
            break;
          }
        }
      }
      if (found) onOpenNote(found);
      else toast(`ノートが見つかりません: ${name}`, { error: true });
    } catch (e) {
      toast(`ノートを開けませんでした: ${e.message}`, { error: true });
    }
  }

  /** パス（ルートからのセグメント）でノートを探す */
  async function findNoteByPath(segs, rootId) {
    let cur = rootId;
    for (let i = 0; i < segs.length; i++) {
      const last = i === segs.length - 1;
      const found = await drive.findChild(cur, segs[i], { folder: !last });
      if (!found) return null;
      if (last) return found;
      cur = found.id;
    }
    return null;
  }

  /** 相対リンク（.md）をアプリ内で開く。見つからなければ同名のノートをルート配下から探す */
  async function openMdLink(href) {
    try {
      const ctx = await getContext();
      const segs = resolveRelativePath(ctx.names, href);
      if (!segs.length) throw new Error('empty');
      let found = await findNoteByPath(segs, ctx.rootId);
      if (!found) {
        const base = segs[segs.length - 1];
        const list = await drive.findByName(base);
        for (const c of list) {
          const chain = await meta.chain(c.parents && c.parents[0], ctx.rootId);
          if (chain) {
            found = c;
            break;
          }
        }
      }
      if (found) onOpenNote(found);
      else toast(`ノートが見つかりません: ${decodeLabel(href)}`, { error: true });
    } catch (e) {
      toast(`ノートを開けませんでした: ${e.message}`, { error: true });
    }
  }
  function decodeLabel(s) {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  }

  el.addEventListener('click', (e) => {
    const wiki = e.target.closest && e.target.closest('a.wikilink');
    if (wiki) {
      e.preventDefault();
      openWikilink(wiki.dataset.note);
      return;
    }
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !el.contains(a)) return;
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) return; // ブラウザに任せる
    e.preventDefault();
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
    const path = href.split(/[?#]/)[0];
    if (!hasScheme && !href.startsWith('#') && /\.md$/i.test(decodeLabel(path))) {
      openMdLink(href);
    } else {
      toast(`このリンクは開けません: ${href}`, { error: true });
    }
  });
  el.addEventListener('change', (e) => {
    const box = e.target;
    if (!box || !box.matches || !box.matches('input[type="checkbox"][data-md-task]')) return;
    const idx = Number(box.getAttribute('data-md-task'));
    // marked が作ったものだけ（nonce が一致）。生 HTML の <input> は無視
    if (!tasksEnabled || box.getAttribute('data-md-nonce') !== currentNonce || taskLines[idx] === undefined) {
      box.checked = !box.checked;
      return;
    }
    onToggleTask(taskLines[idx], taskSource);
  });

  return { render };
}
