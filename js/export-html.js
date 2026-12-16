// プレビューの DOM から、Google ドキュメントの HTML 取り込みで崩れにくい自己完結した HTML を作る（§17.5）。
// Google ドキュメントは <style> とインラインスタイルの一部しか解釈しないため、重要な見た目はインラインスタイルでも付ける。
// 純粋な部分（pre の空白変換・色の置き換え・サイズ計算・エスケープ）は DOM なしで試せるよう分けて export する。
// DOM には読み込み時に触れない（node のテストから import する）。

const NBSP = ' ';
const MAX_HTML_BYTES = 4.5 * 1024 * 1024; // Drive の HTML 取り込みの上限（5MB）に余裕を持たせる
const MAX_DISPLAY_WIDTH = 600; // PDF 上の画像の表示幅の上限（px）
const FONT_STACK = "'Noto Sans JP', Arial, sans-serif";
const MONO_STACK = "'Courier New', monospace";
const CODE_BG = '#f1f2f4';
const CELL_STYLE = 'border:1px solid #d9dce1;padding:4px 8px';
const COLOR_VARS = [
  ['var(--color-red)', '#c62828'],
  ['var(--color-orange)', '#c25e00'],
  ['var(--color-yellow)', '#9a7400'],
];

/** HTML の特殊文字をエスケープする（属性値にも使える） */
export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** style 内の CSS 変数（赤・橙・黄）を実際の色に置き換える（ドキュメントは var() を解釈しない） */
export function replaceColorVars(style) {
  let out = String(style ?? '');
  for (const [v, c] of COLOR_VARS) out = out.split(v).join(c);
  return out;
}

/**
 * pre の中身を HTML にする。改行は <br>、連続する空白・行頭の空白は &nbsp;、タブは &nbsp; 2文字分にして保つ。
 * 単独の空白は残す（折り返せるように）
 */
export function preToHtml(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => {
      const s = line
        .replace(/\t/g, NBSP + NBSP)
        .replace(/ {2,}/g, (m) => NBSP.repeat(m.length))
        .replace(/^ /, NBSP);
      return escapeHtml(s).split(NBSP).join('&nbsp;');
    })
    .join('<br>');
}

/** 表示サイズ。width 属性（あれば）と naturalWidth の小さいほう、上限 maxWidth。縦横比を保つ */
export function displaySize(naturalWidth, naturalHeight, attrWidth = null, maxWidth = MAX_DISPLAY_WIDTH) {
  let w = naturalWidth;
  if (Number.isFinite(attrWidth) && attrWidth > 0) w = Math.min(w, attrWidth);
  w = Math.min(w, maxWidth);
  w = Math.max(1, Math.round(w));
  const h = Math.max(1, Math.round((naturalHeight * w) / naturalWidth));
  return { width: w, height: h };
}

/** 長辺が maxSide 以下になるように縮小したサイズ（拡大はしない） */
export function fitWithin(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function addStyle(el, css) {
  const cur = el.getAttribute('style');
  el.setAttribute('style', cur ? `${cur.replace(/;\s*$/, '')};${css}` : css);
}

function htmlBytes(html) {
  return new TextEncoder().encode(html).length;
}

/** 読み込み済みの img を、白地の JPEG の data URL にする。canvas は使い終えたら 0 に縮めてメモリを解放する */
function imageToJpeg(img, maxSide, quality) {
  const doc = img.ownerDocument;
  const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, maxSide);
  const canvas = doc.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function imageFailureText(doc, alt) {
  return doc.createTextNode(`（画像を表示できません: ${alt || ''}）`);
}

/**
 * 描画済みのプレビュー root から、PDF 変換用の HTML 文書を作る。元の DOM は変更しない。
 * 画像は読み込み済みであること（呼び出し側が waitForImages で待つ）
 * @returns {Promise<string>}
 */
export async function buildExportHtml(root, title) {
  const doc = root.ownerDocument;
  const clone = root.cloneNode(true);

  // 元と複製を同じ順番で対応づける（要素を消す前に。checked は元の DOM のプロパティで判定する）
  const origChecks = [...root.querySelectorAll('input[type="checkbox"]')];
  const cloneChecks = [...clone.querySelectorAll('input[type="checkbox"]')];
  const origImgs = [...root.querySelectorAll('img')];
  const cloneImgs = [...clone.querySelectorAll('img')];

  // 操作用の部品を消す
  clone.querySelectorAll('.preview-notice, .outside-mark, .pdf-card-body, .pdf-card .btn, button').forEach((e) => e.remove());

  // PDF カード → 1行の段落、vault 外の埋め込みは中身だけ残す
  for (const card of clone.querySelectorAll('.pdf-card')) {
    const t = card.querySelector('.pdf-card-title');
    const p = doc.createElement('p');
    p.textContent = t ? t.textContent.trim() : '📄';
    card.replaceWith(p);
  }
  for (const w of clone.querySelectorAll('.outside-embed')) w.replaceWith(...w.childNodes);

  // チェックボックス → 文字
  cloneChecks.forEach((cb, i) => {
    if (!clone.contains(cb)) return;
    cb.replaceWith(doc.createTextNode(origChecks[i] && origChecks[i].checked ? '☑ ' : '☐ '));
  });
  clone.querySelectorAll('li.task').forEach((li) => addStyle(li, 'list-style-type:none'));

  // frontmatter のプロパティ → 2列の表
  for (const box of clone.querySelectorAll('.fm-props')) {
    const table = doc.createElement('table');
    addStyle(table, 'border-collapse:collapse');
    for (const row of box.querySelectorAll('.fm-row')) {
      const tr = doc.createElement('tr');
      const k = doc.createElement('td');
      const v = doc.createElement('td');
      k.textContent = (row.querySelector('.fm-key')?.textContent || '').trim();
      v.textContent = (row.querySelector('.fm-val')?.textContent || '').trim().replace(/\s+/g, ' ');
      addStyle(k, `${CELL_STYLE};font-weight:bold;color:#6b7280`);
      addStyle(v, CELL_STYLE);
      tr.append(k, v);
      table.appendChild(tr);
    }
    box.replaceWith(table);
  }

  // リンク：http(s) / mailto は href だけ残し、それ以外（wikilink・タグなど）は文字だけ残す
  for (const a of clone.querySelectorAll('a')) {
    const href = a.getAttribute('href') || '';
    if (/^(https?:|mailto:)/i.test(href)) {
      for (const attr of [...a.attributes]) if (attr.name !== 'href') a.removeAttribute(attr.name);
    } else {
      const span = doc.createElement('span');
      span.append(...a.childNodes);
      a.replaceWith(span);
    }
  }

  // style 内の CSS 変数
  clone.querySelectorAll('[style]').forEach((e) => e.setAttribute('style', replaceColorVars(e.getAttribute('style'))));

  clone.querySelectorAll('p, li').forEach((e) => addStyle(e, 'line-height:1.6'));

  // コード：pre は等幅の背景つきブロック、行内の code も等幅＋背景
  for (const pre of clone.querySelectorAll('pre')) {
    const p = doc.createElement('p');
    addStyle(p, `font-family:${MONO_STACK};font-size:10pt;line-height:1.4;background:${CODE_BG};padding:6px 8px`);
    p.innerHTML = preToHtml(pre.textContent);
    pre.replaceWith(p);
  }
  clone.querySelectorAll('code').forEach((c) => addStyle(c, `font-family:${MONO_STACK};background:${CODE_BG}`));

  // 表・引用・見出し・段落
  clone.querySelectorAll('table').forEach((t) => addStyle(t, 'border-collapse:collapse'));
  clone.querySelectorAll('th, td').forEach((c) => {
    if (!c.getAttribute('style') || !c.getAttribute('style').includes('border:')) addStyle(c, CELL_STYLE);
  });
  clone.querySelectorAll('th').forEach((c) => addStyle(c, 'font-weight:bold;background:#f1f2f4'));
  clone.querySelectorAll('blockquote').forEach((q) => addStyle(q, 'margin:0 0 0 12px;padding-left:12px;color:#6b7280'));
  clone.querySelectorAll('h1').forEach((h) => addStyle(h, 'font-size:20pt;font-weight:bold'));
  clone.querySelectorAll('h2').forEach((h) => addStyle(h, 'font-size:16pt;font-weight:bold'));
  clone.querySelectorAll('h3').forEach((h) => addStyle(h, 'font-size:13pt;font-weight:bold'));

  // 画像：失敗したものは文字にし、成功したものは表示サイズを付ける。変換は1枚ずつ順番に行う
  const converts = []; // blob: / data: の画像（あとで JPEG にする）
  cloneImgs.forEach((ci, i) => {
    if (!clone.contains(ci)) return;
    const oi = origImgs[i];
    const alt = (oi && oi.alt) || ci.getAttribute('alt') || '';
    if (!oi || !oi.naturalWidth) {
      ci.replaceWith(imageFailureText(doc, alt));
      return;
    }
    const attrW = parseInt(oi.getAttribute('width'), 10);
    const size = displaySize(oi.naturalWidth, oi.naturalHeight, Number.isNaN(attrW) ? null : attrW);
    const src = oi.currentSrc || oi.getAttribute('src') || '';
    for (const attr of [...ci.attributes]) ci.removeAttribute(attr.name);
    ci.setAttribute('alt', alt);
    ci.setAttribute('width', String(size.width));
    ci.setAttribute('height', String(size.height));
    if (/^(blob:|data:)/i.test(src)) converts.push({ ci, oi, alt });
    else ci.setAttribute('src', src);
  });

  // 余計な属性を落とす（class, id, data-*, title）
  for (const e of clone.querySelectorAll('*')) {
    for (const attr of [...e.attributes]) {
      if (attr.name === 'class' || attr.name === 'id' || attr.name === 'title' || attr.name.startsWith('data-')) e.removeAttribute(attr.name);
    }
  }

  const compose = () =>
    '<!DOCTYPE html>\n<html lang="ja"><head><meta charset="utf-8">' +
    `<title>${escapeHtml(title)}</title>` +
    '<style>@page { size: A4; margin: 18mm 16mm }' +
    `body { font-family: ${FONT_STACK}; font-size: 11pt; line-height: 1.6; color: #1f2328 }` +
    'h1 { font-size: 20pt } h2 { font-size: 16pt } h3 { font-size: 13pt }' +
    'table { border-collapse: collapse } th, td { border: 1px solid #d9dce1; padding: 4px 8px }' +
    'blockquote { margin: 0 0 0 12px; padding-left: 12px; color: #6b7280 }</style></head>' +
    `<body style="font-family:${FONT_STACK};font-size:11pt;line-height:1.6;color:#1f2328">${clone.innerHTML}</body></html>`;

  const encodeAll = async (maxSide, quality) => {
    for (const c of converts) {
      if (c.failed) continue;
      try {
        c.ci.setAttribute('src', imageToJpeg(c.oi, maxSide, quality));
      } catch {
        c.failed = true;
        c.ci.replaceWith(imageFailureText(doc, c.alt));
      }
      await Promise.resolve(); // 1枚ごとに処理を譲る
    }
  };

  await encodeAll(1400, 0.85);
  let html = compose();
  if (converts.length && htmlBytes(html) > MAX_HTML_BYTES) {
    await encodeAll(900, 0.7); // それでも超えたらそのまま進む
    html = compose();
  }
  return html;
}
