// Obsidian のブックマーク（`.obsidian/bookmarks.json`）の読み書き。純粋関数。仕様は docs/SPEC.md §16.1。
// 形式: {"items": [{"type": "file", "ctime": 1700000000000, "path": "フォルダ/ノート.md", "subpath"?: "#見出し", "title"?: "…"},
//                  {"type": "group", "title": "…", "items": [...]}, {"type": "folder" | "search" | "url" | …}]}
// このアプリが変えるのは type "file" の項目だけ。それ以外（グループ・フォルダ・検索など）と未知のキーはそのまま残す。

/** パスの比較用（Drive と Mac の正規化の違い、大文字小文字の違いを吸収する） */
export const pathKey = (p) => String(p || '').normalize('NFC').toLowerCase();

const isNotePath = (p) => typeof p === 'string' && /\.md$/i.test(p);
const isFileItem = (it) => it && typeof it === 'object' && it.type === 'file' && typeof it.path === 'string';
const subOf = (it) => (typeof it.subpath === 'string' ? it.subpath : '');

/** bookmarks.json の本文 → データ。空なら空の一覧。JSON として壊れている・形が違うなら null（書き換えない） */
export function parseBookmarks(text) {
  if (!String(text || '').trim()) return { items: [] };
  try {
    const d = JSON.parse(text);
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    if (d.items === undefined) return { ...d, items: [] };
    return Array.isArray(d.items) ? d : null;
  } catch {
    return null;
  }
}

/** Obsidian と同じ 2 スペースの字下げ */
export const serializeBookmarks = (data) => JSON.stringify(data, null, 2);

/**
 * ピン留めの一覧（ノートだけ）。グループの中も順にたどって平らにする。同じノート・同じ見出しは最初の1つだけ。
 * @returns {{path: string, subpath: string, title: string}[]}
 */
export function pinnedNotes(data) {
  const out = [];
  const seen = new Set();
  const walk = (items) => {
    for (const it of items || []) {
      if (it && it.type === 'group' && Array.isArray(it.items)) walk(it.items);
      else if (isFileItem(it) && isNotePath(it.path)) {
        const subpath = subOf(it);
        const k = `${pathKey(it.path)}\n${subpath}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({ path: it.path, subpath, title: typeof it.title === 'string' ? it.title : '' });
      }
    }
  };
  if (data) walk(data.items);
  return out;
}

/** ノートそのもの（見出しなし）がピン留めされているか */
export function isPinned(data, path) {
  const k = pathKey(path);
  return pinnedNotes(data).some((p) => !p.subpath && pathKey(p.path) === k);
}

/** 項目を消したり書き換えたりした新しいデータ。何も変わらなければ同じオブジェクトを返す */
function mapItems(data, fn) {
  let changed = false;
  const walk = (items) => {
    const out = [];
    for (const it of items) {
      if (it && it.type === 'group' && Array.isArray(it.items)) {
        const inner = walk(it.items);
        out.push(inner === it.items ? it : { ...it, items: inner });
        continue;
      }
      if (!isFileItem(it)) {
        out.push(it);
        continue;
      }
      const r = fn(it);
      if (r !== it) changed = true;
      if (r) out.push(r);
    }
    return changed ? out : items;
  };
  const items = walk(data.items);
  return changed ? { ...data, items } : data;
}

/** 末尾に追加する（Obsidian と同じ）。すでにあれば何もしない */
export function addPin(data, path, now = Date.now()) {
  if (isPinned(data, path)) return data;
  return { ...data, items: [...data.items, { type: 'file', ctime: now, path }] };
}

/** ピン留めを外す（グループの中も含め、同じノート・同じ見出しの項目をすべて） */
export function removePin(data, path, subpath = '') {
  const k = pathKey(path);
  return mapItems(data, (it) => (pathKey(it.path) === k && subOf(it) === subpath ? null : it));
}

const under = (p, dir) => pathKey(p).startsWith(`${pathKey(dir)}/`);

/** 名前を変えたノート / フォルダに合わせてパスを直す（フォルダなら中のノートも） */
export function renamePath(data, oldPath, newPath) {
  if (oldPath === newPath) return data;
  const depth = oldPath.split('/').length;
  return mapItems(data, (it) => {
    if (pathKey(it.path) === pathKey(oldPath)) return { ...it, path: newPath };
    if (under(it.path, oldPath)) return { ...it, path: [newPath, ...it.path.split('/').slice(depth)].join('/') };
    return it;
  });
}

/** ゴミ箱に入れたノート / フォルダ（中のノートも）のピン留めを外す */
export function removePath(data, path) {
  return mapItems(data, (it) => (pathKey(it.path) === pathKey(path) || under(it.path, path) ? null : it));
}

/** 一覧での表示名：title → `ノート名 › 見出し` → ノート名 */
export function pinLabel(pin) {
  if (pin.title) return pin.title;
  const base = pin.path.slice(pin.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const heading = headingOf(pin.subpath);
  return heading ? `${base} › ${heading}` : base;
}

/** subpath（`#見出し` / `#^ブロック`）のうち見出しの部分。見出しでなければ '' */
export function headingOf(subpath) {
  if (!subpath || !subpath.startsWith('#') || subpath.startsWith('#^')) return '';
  return subpath.slice(1);
}
