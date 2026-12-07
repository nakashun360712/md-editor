// プレビュー描画: marked → DOMPurify。チェックボックス操作・画像表示・[[リンク]]。
import { marked } from 'https://cdn.jsdelivr.net/npm/marked@12.0.2/lib/marked.esm.js';
import DOMPurify from 'https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.es.mjs';
import { resolveRelativePath, parseObsidianEmbed } from './md-utils.js';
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
marked.use({ gfm: true, breaks: true, renderer });

/**
 * @param {object} o
 * @param {HTMLElement} o.el 描画先
 * @param {object} o.drive
 * @param {() => Promise<{rootId: string, folderId: string, names: string[]}>} o.getContext
 *   現在のノートのフォルダ情報（names はルートからそのフォルダまでのフォルダ名）
 * @param {(index: number) => void} o.onToggleTask n 番目のタスクが押された
 * @param {(entry) => void} o.onOpenNote [[リンク]] で見つかったノート
 * @param {object} o.meta createMetaCache の戻り値
 */
export function createPreview({ el, drive, getContext, onToggleTask, onOpenNote, meta }) {
  const urlCache = new Map(); // キー -> Promise<objectURL>
  let renderSeq = 0;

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
    root.querySelectorAll('input[type="checkbox"]').forEach((box, i) => {
      box.removeAttribute('disabled');
      box.dataset.taskIndex = String(i);
      const li = box.closest('li');
      if (li) li.classList.add('task');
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
    const html = marked.parse(source || '');
    el.innerHTML = DOMPurify.sanitize(html);
    transformWikiSyntax(el);
    finishTasks(el);
    finishLinks(el);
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

  el.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a.wikilink');
    if (a) {
      e.preventDefault();
      openWikilink(a.dataset.note);
    }
  });
  el.addEventListener('change', (e) => {
    const box = e.target;
    if (box && box.matches && box.matches('input[type="checkbox"][data-task-index]')) {
      onToggleTask(parseInt(box.dataset.taskIndex, 10));
    }
  });

  return { render };
}
