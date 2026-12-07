// プレビュー描画: marked → DOMPurify。チェックボックス操作・画像表示・[[リンク]]。
import { marked } from 'https://cdn.jsdelivr.net/npm/marked@12.0.2/lib/marked.esm.js';
import DOMPurify from 'https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.es.mjs';
import { resolveRelativePath, collectTaskTexts, findTaskLines } from './md-utils.js';
import { parseLink, linkLabel, resolveLink, fileKind, headingMatches } from './links.js';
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
 * @param {() => Promise<{rootId: string, folderId: string, names: string[], notePath: string}>} o.getContext
 *   現在のノートのフォルダ情報（names はルートからそのフォルダまでのフォルダ名、notePath はルートからのノートのパス）
 * @param {(lineIndex: number, renderedSource: string) => void} o.onToggleTask タスクが押された（ソースの行番号と、描画に使ったソース）
 * @param {(entry, opts?: {heading?: string}) => void} o.onOpenNote [[リンク]] で見つかったノート（heading は `#見出し` 付きのとき）
 * @param {object} o.meta createMetaCache の戻り値
 * @param {object} o.vault createVaultIndex の戻り値（[[リンク]] の解決に使う）
 */
export function createPreview({ el, drive, getContext, onToggleTask, onOpenNote, meta, vault }) {
  const urlCache = new Map(); // キー -> Promise<objectURL>
  let renderSeq = 0;
  let taskLines = []; // data-md-task の番号 -> ソースの行番号
  let taskSource = '';
  let tasksEnabled = false;
  let currentNonce = '';
  const wikiEntries = new WeakMap(); // 解決できた [[リンク]] の <a> -> 索引のエントリ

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

  /** Obsidian 形式 ![[name]] → objectURL。vault の索引（§12.2）で探し、無ければ ノートのフォルダ → その attachments → ルート → ルートの attachments */
  async function resolveEmbedImage(name, ctx, index) {
    if (index) {
      const hit = resolveLink(index, name, ctx.notePath);
      if (hit && fileKind(hit.name) === 'image') return blobUrlFor(`id:${hit.id}`, hit.id);
    }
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
        const embed = !!m[1];
        const p = parseLink(m[2]);
        if (embed && p.target && IMAGE_EXT_RE.test(p.target)) {
          frag.appendChild(embedImg(p.target, p.width));
        } else {
          // 解決（索引を引く）は描画のあとに非同期で行う。それまでは普通のリンクとして見せる
          const a = document.createElement('a');
          a.href = '#';
          a.className = 'wikilink';
          a.dataset.wiki = embed ? 'embed' : 'link';
          a.dataset.target = p.target;
          a.dataset.heading = p.heading;
          a.dataset.label = linkLabel(p) || m[2].trim();
          a.textContent = a.dataset.label;
          frag.appendChild(a);
        }
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.replaceWith(frag);
    }
  }

  /** `![[x.pdf]]` のカード：「開く」（Drive のビューア）と「ここに表示」（iframe の開閉。最初は閉じている） */
  function pdfCard(entry) {
    const card = document.createElement('div');
    card.className = 'pdf-card';
    const head = document.createElement('div');
    head.className = 'pdf-card-head';
    const title = document.createElement('span');
    title.className = 'pdf-card-title';
    title.textContent = `📄 ${entry.name}`;
    const open = document.createElement('a');
    open.className = 'btn small';
    open.href = drive.fileViewUrl(entry.id);
    open.target = '_blank';
    open.rel = 'noopener noreferrer';
    open.textContent = '開く';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn small';
    toggle.textContent = 'ここに表示';
    const body = document.createElement('div');
    body.className = 'pdf-card-body';
    body.hidden = true;
    toggle.addEventListener('click', () => {
      if (body.hidden) {
        if (!body.firstChild) {
          const frame = document.createElement('iframe');
          frame.src = drive.filePreviewUrl(entry.id);
          frame.title = entry.name;
          frame.loading = 'lazy';
          body.appendChild(frame);
        }
        body.hidden = false;
        toggle.textContent = '閉じる';
      } else {
        body.hidden = true;
        toggle.textContent = 'ここに表示';
      }
    });
    head.append(title, open, toggle);
    card.append(head, body);
    return card;
  }

  /** [[リンク]] / ![[埋め込み]] の索引での解決結果を DOM に反映する */
  function applyResolved(a, entry) {
    const embed = a.dataset.wiki === 'embed';
    const label = a.dataset.label;
    if (!entry) {
      a.classList.add('unresolved');
      a.dataset.state = 'missing';
      return;
    }
    const kind = fileKind(entry.name);
    if (kind === 'note') {
      a.dataset.state = 'note';
      wikiEntries.set(a, entry);
      if (embed) a.textContent = `↪ ${label}`; // ノートの埋め込みは展開せずリンク表示（§12.3）
    } else if (embed && kind === 'pdf') {
      a.replaceWith(pdfCard(entry));
    } else {
      a.dataset.state = 'file';
      a.href = drive.fileViewUrl(entry.id);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `${kind === 'pdf' ? '📄' : '📎'} ${label}`;
    }
  }

  async function resolveWiki(root, seq) {
    const links = [...root.querySelectorAll('a.wikilink[data-wiki]')];
    if (!links.length) return;
    let ctx;
    try {
      ctx = await getContext();
    } catch {
      return;
    }
    const ready = await vault.whenReady();
    if (seq !== renderSeq || !ready) return; // 索引が使えなければ、押したときに旧方式で探す
    const index = vault.get();
    if (!index) return;
    for (const a of links) {
      if (a.isConnected) applyResolved(a, resolveLink(index, a.dataset.target, ctx.notePath));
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
    let index = null;
    if (imgs.some((i) => i.hasAttribute('data-md-embed')) && (await vault.whenReady())) index = vault.get();
    if (seq !== renderSeq) return;
    await Promise.all(
      imgs.map(async (img) => {
        const isEmbed = img.hasAttribute('data-md-embed');
        const ref = isEmbed ? img.dataset.mdEmbed : img.dataset.mdSrc;
        try {
          const url = isEmbed ? await resolveEmbedImage(ref, ctx, index) : await resolveRelativeImage(ref, ctx);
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
    resolveWiki(el, seq);
  }

  /** 索引が使えないときの旧方式（同じフォルダ → ドライブ全体から同名を探してルート配下のもの） */
  async function openWikilink(name, heading = '') {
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
      if (found) onOpenNote(found, { heading });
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
    if (wiki && el.contains(wiki)) {
      const state = wiki.dataset.state;
      if (state === 'file') return; // href（Drive のビューア）を新しいタブで開く。ブラウザに任せる
      e.preventDefault();
      if (state === 'note') onOpenNote(wikiEntries.get(wiki), { heading: wiki.dataset.heading });
      else if (state === 'missing') toast(`ノートが見つかりません: ${wiki.dataset.target}`, { error: true });
      else openWikilink(wiki.dataset.target, wiki.dataset.heading);
      return;
    }
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !el.contains(a) || a.closest('.pdf-card')) return;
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

  /** 見出しまでスクロールする。見つかれば true */
  function scrollToHeading(heading) {
    for (const h of el.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (headingMatches(h.textContent, heading)) {
        h.scrollIntoView({ block: 'start' });
        return true;
      }
    }
    return false;
  }

  return { render, scrollToHeading };
}
