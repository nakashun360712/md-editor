// Obsidian 形式のリンク（[[...]] / ![[...]]）の解析・解決・補完の並べ替え・添付フォルダの決定。
// DOM にも Drive にも依存しない純粋関数（テスト対象）。仕様は docs/SPEC.md §12。
import { FOLDER_MIME } from './md-utils.js';

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic)$/i;

/** 比較用のキー。NFC に正規化して小文字にする（Mac 由来の NFD 名と大文字小文字の違いを吸収） */
export const normKey = (s) => String(s).normalize('NFC').toLowerCase();

const isFolderEntry = (e) => e.mimeType === FOLDER_MIME;
const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const stripMd = (name) => name.replace(/\.md$/i, '');

/** ファイル名の種類。'image' | 'pdf' | 'note' | 'other' */
export function fileKind(name) {
  if (/\.md$/i.test(name)) return 'note';
  if (/\.pdf$/i.test(name)) return 'pdf';
  if (IMAGE_EXT_RE.test(name)) return 'image';
  return 'other';
}

// ---------- 解析 ----------

/**
 * `[[` と `]]` の間の文字列を分解する。
 * `a#見出し|表示名` → {target:'a', heading:'見出し', alias:'表示名', width:null}
 * alias が `300` / `300x200` なら width（埋め込み画像の幅）にもなる。
 */
export function parseLink(inner) {
  let main = String(inner);
  let alias = '';
  const pipe = main.indexOf('|');
  if (pipe >= 0) {
    alias = main.slice(pipe + 1).trim();
    main = main.slice(0, pipe);
    if (main.endsWith('\\')) main = main.slice(0, -1); // 表の中の `\|`
  }
  let heading = '';
  const hash = main.indexOf('#');
  if (hash >= 0) {
    heading = main.slice(hash + 1).trim();
    main = main.slice(0, hash);
  }
  const w = /^(\d+)(?:x\d+)?$/.exec(alias);
  return { target: main.trim(), heading, alias, width: w ? parseInt(w[1], 10) : null };
}

/** 表示用のラベル。`[[a|表示名]]` → 表示名、`[[a#見出し]]` → `a > 見出し` */
export function linkLabel({ target, heading, alias }) {
  if (alias) return alias;
  if (!heading) return target;
  const parts = heading.split('#').map((s) => s.trim()).filter(Boolean);
  return [target, ...parts].filter(Boolean).join(' > ');
}

/** 本文から [[...]] / ![[...]] を取り出す（フェンス付きコードブロックとインラインコードの中は除く） */
export function extractLinks(text) {
  const out = [];
  let fence = null;
  let offset = 0;
  for (const line of String(text).split('\n')) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
    } else if (!fence) {
      const masked = line.replace(/(`+)[^`]*?\1/g, (s) => ' '.repeat(s.length));
      const re = /(!?)\[\[([^\[\]\n]+)\]\]/g;
      let r;
      while ((r = re.exec(masked))) {
        out.push({ embed: !!r[1], raw: r[0], index: offset + r.index, ...parseLink(r[2]) });
      }
    }
    offset += line.length + 1;
  }
  return out;
}

// ---------- 索引 ----------

/**
 * 索引エントリの配列 {id, name, mimeType, parentId, path} から、検索用の索引を作る。
 * files は フォルダ以外。byName は 名前キー → ファイル配列、byPath は パスキー → ファイル。
 */
export function makeIndex(entries) {
  const files = [];
  const byName = new Map();
  const byPath = new Map();
  for (const e of entries) {
    if (isFolderEntry(e)) continue;
    files.push(e);
    const nk = normKey(e.name);
    if (!byName.has(nk)) byName.set(nk, []);
    byName.get(nk).push(e);
    byPath.set(normKey(e.path), e);
  }
  return { entries, files, byName, byPath };
}

/** 複数候補から選ぶ：リンク元と同じフォルダ → パスが最も短いもの */
function pickBest(list, fromNotePath) {
  if (!list.length) return null;
  const fromDir = fromNotePath ? normKey(dirOf(fromNotePath)) : null;
  const same = fromDir === null ? [] : list.filter((e) => normKey(dirOf(e.path)) === fromDir);
  const pool = same.length ? same : list;
  return [...pool].sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))[0];
}

/** 拡張子らしい末尾（`.pdf` `.md` など。`Ver 1.2` の `.2` は拡張子とみなさない） */
const hasExtLike = (name) => /\.[A-Za-z][A-Za-z0-9]{0,4}$/.test(name);

/** 試す名前の順序：拡張子らしいものがあればそのまま → `.md` 付き、無ければ `.md` 付き → そのまま */
function nameCandidates(name) {
  if (/\.md$/i.test(name)) return [name];
  return hasExtLike(name) ? [name, `${name}.md`] : [`${name}.md`, name];
}

function cleanSegments(segments) {
  const out = [];
  for (const s of segments) {
    if (s === '' || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return out;
}

/**
 * リンク先を解決する（Obsidian と同じ規則。§12.2）。
 * @param {ReturnType<typeof makeIndex>} index
 * @param {string} target `a` / `a#見出し` / `フォルダ/a|表示名` など（# と | 以降は無視する）
 * @param {string} [fromNotePath] リンク元ノートのルートからのパス（例 `研究/メモ.md`）
 * @returns 索引のエントリ、見つからなければ null。target が空（`[[#見出し]]`）のときはリンク元ノート自身
 */
export function resolveLink(index, target, fromNotePath = '') {
  const { target: name } = parseLink(target);
  if (!name) return fromNotePath ? index.byPath.get(normKey(fromNotePath)) || null : null;

  if (name.includes('/')) {
    const abs = cleanSegments(name.replace(/^\/+/, '').split('/'));
    const fromDirSegs = fromNotePath ? dirOf(fromNotePath).split('/').filter(Boolean) : [];
    const rel = cleanSegments([...fromDirSegs, ...name.split('/')]);
    for (const segs of [abs, rel]) {
      if (!segs.length) continue;
      const base = segs.join('/');
      for (const cand of nameCandidates(base)) {
        const hit = index.byPath.get(normKey(cand));
        if (hit) return hit;
      }
    }
    // Obsidian と同様、パスの末尾が一致するものも探す（`b/c` → `a/b/c.md`）
    const tails = nameCandidates(abs.join('/')).map((c) => `/${normKey(c)}`);
    const list = index.files.filter((e) => {
      const p = `/${normKey(e.path)}`;
      return tails.some((t) => p.endsWith(t));
    });
    return pickBest(list, fromNotePath);
  }

  for (const cand of nameCandidates(name)) {
    const list = index.byName.get(normKey(cand));
    if (list && list.length) return pickBest(list, fromNotePath);
  }
  return null;
}

// ---------- 補完 ----------

/** `[[` の後に入力された文字列（カーソル位置まで）と開始位置。補完を出す状況でなければ null */
export function detectLinkTrigger(text, caret) {
  const head = text.slice(0, caret);
  const open = head.lastIndexOf('[[');
  if (open < 0) return null;
  const query = head.slice(open + 2);
  if (/[\]\n|#]/.test(query) || query.length > 120) return null;
  return { start: open + 2, query };
}

/** 補完で挿入する文字列（`]]` は含まない）。同名ファイルが複数あるときだけフォルダ付き。`.md` は付けない */
export function insertTextFor(index, entry) {
  const dup = (index.byName.get(normKey(entry.name)) || []).length > 1;
  const base = dup ? entry.path : entry.name;
  return /\.md$/i.test(entry.name) ? stripMd(base) : base;
}

/**
 * 補完候補を並べる。ノート → 添付の順に、それぞれ「名前の前方一致 → 部分一致 → パスの部分一致」。最大 limit 件。
 * @returns {{entry, label: string, dir: string, insert: string}[]}
 */
export function rankCompletions(index, query, limit = 20) {
  const q = normKey(String(query).trim());
  const rows = [];
  for (const entry of index.files) {
    const isNote = /\.md$/i.test(entry.name);
    const label = isNote ? stripMd(entry.name) : entry.name;
    let tier = 0;
    if (q) {
      const nk = normKey(label);
      if (nk.startsWith(q)) tier = 0;
      else if (nk.includes(q)) tier = 1;
      else if (normKey(entry.path).includes(q)) tier = 2;
      else continue;
    }
    rows.push({ entry, label, isNote, tier });
  }
  rows.sort(
    (a, b) =>
      (a.isNote ? 0 : 1) - (b.isNote ? 0 : 1) ||
      a.tier - b.tier ||
      a.label.localeCompare(b.label, 'ja', { numeric: true }) ||
      a.entry.path.localeCompare(b.entry.path),
  );
  return rows.slice(0, limit).map((r) => ({
    entry: r.entry,
    label: r.label,
    dir: dirOf(r.entry.path),
    insert: insertTextFor(index, r.entry),
  }));
}

// ---------- 見出し ----------

const headingKey = (s) => normKey(s.replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim());

/** 見出しリンクの比較用キー（ネストした `H1#H2` は最後の見出し。ブロック参照 `^id` は null） */
export function headingTargetKey(heading) {
  const parts = String(heading || '').split('#').map((s) => s.trim()).filter(Boolean);
  const last = parts[parts.length - 1];
  if (!last || last.startsWith('^')) return null;
  return headingKey(last);
}

/** 本文中で見出し heading の行番号（0 始まり）。フェンス内は除く。無ければ -1 */
export function findHeadingLine(text, heading) {
  const key = headingTargetKey(heading);
  if (key === null) return -1;
  let fence = null;
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const m = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(lines[i]);
    if (m && headingKey(m[1]) === key) return i;
  }
  return -1;
}

/** プレビュー用：見出し要素のテキストが heading と一致するか */
export function headingMatches(headingText, heading) {
  const key = headingTargetKey(heading);
  return key !== null && headingKey(headingText) === key;
}

// ---------- 添付ファイルの保存先 / 挿入形式（§12.5） ----------

/** `.obsidian/app.json` の中身から使う設定を取り出す。壊れていれば {}（ファイル自体は在る扱い） */
export function parseAppConfig(text) {
  try {
    const j = JSON.parse(text);
    if (!j || typeof j !== 'object') return {};
    const out = {};
    if (typeof j.attachmentFolderPath === 'string') out.attachmentFolderPath = j.attachmentFolderPath;
    if (typeof j.useMarkdownLinks === 'boolean') out.useMarkdownLinks = j.useMarkdownLinks;
    return out;
  } catch {
    return {};
  }
}

/**
 * 画像の保存先と挿入形式を決める。
 * @param {object|null} config parseAppConfig の結果。`.obsidian/app.json` が無ければ null
 * @param {string[]} noteFolderSegs ルートからノートのフォルダまでのフォルダ名
 * @returns {{folderSegs: string[], markdown: boolean}} folderSegs はルートからの保存先フォルダ
 */
export function attachmentPlan(config, noteFolderSegs) {
  if (!config) return { folderSegs: [...noteFolderSegs, 'attachments'], markdown: true };
  const raw = typeof config.attachmentFolderPath === 'string' ? config.attachmentFolderPath.trim() : '';
  let folderSegs;
  if (raw === '.' || raw.startsWith('./') || raw === '..' || raw.startsWith('../')) {
    folderSegs = cleanSegments([...noteFolderSegs, ...raw.split('/')]);
  } else {
    folderSegs = cleanSegments(raw.split('/')); // 未設定・`/` → ルート直下、`/x`・`x` → ルートの x
  }
  return { folderSegs, markdown: config.useMarkdownLinks === true };
}

/** ノートのフォルダから file までの相対パス（セグメント配列） */
export function relativeSegments(fromFolderSegs, targetSegs) {
  let c = 0;
  while (c < fromFolderSegs.length && c < targetSegs.length - 1 && fromFolderSegs[c] === targetSegs[c]) c++;
  return [...new Array(fromFolderSegs.length - c).fill('..'), ...targetSegs.slice(c)];
}

/** アップロードした画像を本文に挿入する文字列 */
export function buildImageLink(plan, fileName, noteFolderSegs) {
  if (!plan.markdown) return `![[${fileName}]]`;
  const rel = relativeSegments(noteFolderSegs, [...plan.folderSegs, fileName]);
  return `![](${rel.map((s) => (s === '..' ? s : encodeURIComponent(s))).join('/')})`;
}

// ---------- ノートに貼ったドライブの URL（§19） ----------

/** Google ドライブのファイルの URL からファイル ID を取り出す。ファイルの URL でなければ null（フォルダ・ドキュメント等も null） */
export function driveFileId(href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'drive.google.com') return null;
  const m = /^\/(?:a\/[^/]+\/)?file\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(u.pathname);
  if (m) return m[1];
  const id = /^\/(?:u\/\d+\/)?(?:open|uc)$/.test(u.pathname) ? u.searchParams.get('id') : null;
  return id && /^[\w-]+$/.test(id) ? id : null;
}

/** フォルダの URL からフォルダ ID を取り出す。フォルダの URL でなければ null */
export function driveFolderId(href) {
  const m = /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/.exec(String(href));
  return m ? m[1] : null;
}

const LINK_FILE_RE = /\.link\.md$/i;

/** リンク用ファイル（§22）の名前か */
export const isLinkFileName = (name) => LINK_FILE_RE.test(name);
/** `旅行.link.md` → `旅行` */
export const linkFileBase = (name) => name.replace(LINK_FILE_RE, '');

/** リンク用ファイルの本文から、最初に出てくるドライブのファイル / フォルダの ID を取り出す。無ければ null */
export function linkFileTarget(text) {
  for (const [url] of String(text).matchAll(/https:\/\/drive\.google\.com\/[^\s<>()[\]"'`]+/g)) {
    const id = driveFileId(url) || driveFolderId(url);
    if (id) return id;
  }
  return null;
}

// ---------- vault の外にあるファイル（§13） ----------

/**
 * §12.2 で解決できなかったリンクのうち、ドライブ全体から名前で探す対象のファイル名（パス付きなら最後の要素）。
 * `.md` のノートと、拡張子の無い名前（ノートへのリンク）は対象外なので null。
 */
export function outsideCandidateName(target) {
  const { target: name } = parseLink(target);
  if (!name) return null;
  const base = name.split('/').pop().trim();
  if (!base || /\.md$/i.test(base) || !hasExtLike(base)) return null;
  return base;
}

/** vault 外の候補を、更新日時が新しい順に並べる（同じなら id 順で決定的に） */
export function sortOutsideEntries(list) {
  const t = (e) => {
    const n = Date.parse(e.modifiedTime || '');
    return Number.isNaN(n) ? 0 : n;
  };
  return [...list].sort((a, b) => t(b) - t(a) || String(a.id).localeCompare(String(b.id)));
}

/** リンクの後ろに付ける目印。同名が複数なら件数も出す */
export function outsideMarkText(count) {
  return count > 1 ? `（vault 外・同名 ${count} 件）` : '（vault 外）';
}
