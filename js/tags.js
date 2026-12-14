// タグ（本文の #タグ と frontmatter の tags:）の解析・集計・補完の並べ替え。
// DOM にも Drive にも依存しない純粋関数（テスト対象）。仕様は docs/SPEC.md §15。
import { normKey } from './links.js';

/** タグに使える文字（文字・数字・結合文字・`_`・`-`・`/`・絵文字） */
const TAG_CHAR = String.raw`\p{L}\p{N}\p{M}_\-/\p{Extended_Pictographic}‍️`;
const TAG_BODY_RE = new RegExp(`^[${TAG_CHAR}]+$`, 'u');
/** 行の中の候補：`#` の直前は行頭か空白（直前の文字は m[1] で受ける） */
const INLINE_TAG_RE = new RegExp(`(^|\\s)#([${TAG_CHAR}]+)`, 'gu');
const TRAILING_TAG_RE = new RegExp(`(^|\\s)#([${TAG_CHAR}]*)$`, 'u');
const LEADING_TAG_CHARS_RE = new RegExp(`^[${TAG_CHAR}]*`, 'u');

/** 比較用のキー（大文字小文字を区別しない・NFC） */
export const tagKey = (name) => normKey(name);

/**
 * タグ名として正しければ整えた名前（末尾の `/` を除く）、正しくなければ null。
 * 数字と `/` だけのもの、`/` で始まるもの、空はタグではない。
 */
export function cleanTagName(raw) {
  const name = String(raw).replace(/\/+$/, '');
  if (!name || name.startsWith('/') || !TAG_BODY_RE.test(name)) return null;
  if (!/[^\p{N}/]/u.test(name)) return null;
  return name;
}

/** `a/b/c` → ['a', 'a/b', 'a/b/c']（入れ子のタグの祖先と自身） */
export function tagLineage(name) {
  const parts = String(name).split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

// ---------- 1 行の中のタグ ----------

/**
 * 行（またはテキストノード）の中のタグを探す。
 * @param {string} text
 * @param {boolean} [atBoundary] text の先頭の直前が行頭か空白なら true（プレビューで要素をまたぐとき用）
 * @returns {{index: number, length: number, name: string}[]} index は `#` の位置、length は `#` からタグの末尾まで
 */
export function findInlineTags(text, atBoundary = true) {
  const out = [];
  const s = String(text);
  INLINE_TAG_RE.lastIndex = 0;
  let m;
  while ((m = INLINE_TAG_RE.exec(s))) {
    const hash = m.index + m[1].length;
    if (hash === 0 && !atBoundary) continue;
    const name = cleanTagName(m[2]);
    if (!name) continue;
    out.push({ index: hash, length: 1 + name.length, name });
  }
  return out;
}

// ---------- frontmatter ----------

/**
 * 先頭の frontmatter の範囲。1 行目が `---` で、後ろに `---` か `...` の行があるときだけ。
 * @returns {{endLine: number, lines: string[]} | null} endLine は閉じの行（0 始まり）、lines は中身の行
 */
export function splitFrontmatter(text) {
  const lines = String(text).split(/\r\n|\r|\n/);
  if (!/^---[ \t]*$/.test(lines[0] || '')) return null;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) return { endLine: i, lines: lines.slice(1, i) };
  }
  return null;
}

const unquote = (s) => {
  const t = String(s).trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) return t.slice(1, -1);
  return t;
};

/** `[a, b]` のフロー形式なら要素の配列、そうでなければ null */
function flowList(value) {
  const t = value.trim();
  if (!t.startsWith('[') || !t.endsWith(']')) return null;
  const inner = t.slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(',').map(unquote).filter((v) => v !== '');
}

/**
 * frontmatter の中身を、表示とタグの読み取りに足りる範囲で解析する（YAML の一部だけ）。
 * - `key: value` → {key, list: false, values: [value]}
 * - `key: [a, b]` / `key:` + `  - a` の行 → {key, list: true, values: [...]}
 * - それ以外のインデントされた行は直前の値に空白でつなげる
 * @param {string[]} lines splitFrontmatter の lines
 * @returns {{key: string, list: boolean, values: string[]}[]}
 */
export function parseFrontmatterProps(lines) {
  const props = [];
  let cur = null;
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const top = /^([^\s:#-][^:]*?)\s*:(?:\s+(.*?)|\s*)$/.exec(line);
    if (top && !/^\s/.test(line)) {
      const raw = (top[2] || '').trim();
      const fl = flowList(raw);
      cur = { key: top[1].trim(), list: fl !== null, values: fl !== null ? fl : raw && !/^[|>][+-]?$/.test(raw) ? [unquote(raw)] : [] };
      props.push(cur);
      continue;
    }
    if (!cur) continue;
    const item = /^\s*-\s+(.*)$/.exec(line) || /^\s*-()$/.exec(line);
    if (item && (cur.list || !cur.values.length)) {
      cur.list = true;
      const v = unquote(item[1]);
      if (v !== '') cur.values.push(v);
    } else if (/^\s/.test(line)) {
      const v = line.trim();
      if (cur.list && cur.values.length) cur.values[cur.values.length - 1] += ` ${v}`;
      else cur.values = [cur.values.length ? `${cur.values[0]} ${v}` : v];
    }
  }
  return props;
}

/** プロパティから frontmatter のタグを取り出す（キー `tags` / `tag`） */
export function tagsFromProps(props) {
  const out = [];
  for (const p of props) {
    if (!/^tags?$/i.test(p.key)) continue;
    const raw = p.list ? p.values : p.values.flatMap((v) => v.split(/[,\s]+/));
    for (const v of raw) {
      const name = cleanTagName(unquote(v).replace(/^#/, ''));
      if (name) out.push(name);
    }
  }
  return out;
}

/** 描画用：frontmatter の行を空行に置き換えたソース（行数は変えない）と、解析結果。frontmatter が無ければ fm は null */
export function maskFrontmatter(text) {
  const src = String(text);
  const fm = splitFrontmatter(src);
  if (!fm) return { body: src, fm: null };
  const lines = src.split(/\r\n|\r|\n/);
  for (let i = 0; i <= fm.endLine; i++) lines[i] = '';
  const props = parseFrontmatterProps(fm.lines);
  return { body: lines.join('\n'), fm: { props, tags: tagsFromProps(props) } };
}

// ---------- ノート全体 ----------

/** フェンス付きコードブロックの開閉を追う（links.js の extractLinks と同じ規則） */
function fenceStep(line, fence) {
  const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
  if (!m) return { fence, isFence: false };
  if (!fence) return { fence: m[1][0], isFence: true };
  if (m[1][0] === fence) return { fence: null, isFence: true };
  return { fence, isFence: false };
}

const maskInlineCode = (line) => line.replace(/(`+)[^`]*?\1/g, (s) => ' '.repeat(s.length));

/** ノートのタグ（frontmatter → 本文の順、大文字小文字の違いは最初の綴りにまとめる） */
export function extractTags(text) {
  const { body, fm } = maskFrontmatter(text);
  const seen = new Map();
  const push = (name) => {
    const k = tagKey(name);
    if (!seen.has(k)) seen.set(k, name);
  };
  if (fm) fm.tags.forEach(push);
  let fence = null;
  for (const line of body.split('\n')) {
    const st = fenceStep(line, fence);
    fence = st.fence;
    if (st.isFence || fence) continue;
    if (!line.includes('#')) continue;
    for (const t of findInlineTags(maskInlineCode(line))) push(t.name);
  }
  return [...seen.values()];
}

// ---------- 集計 ----------

/**
 * ノートごとのタグから、タグごとのノートの集合を作る（入れ子の親には子孫のノートも入れる）。
 * @param {Iterable<[string, string[]]>} noteTags [ノートの id, タグ名の配列]
 * @returns {Map<string, {key: string, name: string, direct: Set<string>, all: Set<string>}>} キーは tagKey
 */
export function summarizeTags(noteTags) {
  const map = new Map();
  const node = (name) => {
    const key = tagKey(name);
    if (!map.has(key)) map.set(key, { key, name, direct: new Set(), all: new Set() });
    return map.get(key);
  };
  for (const [id, tags] of noteTags) {
    for (const t of tags) {
      const lineage = tagLineage(t);
      lineage.forEach((anc) => node(anc).all.add(id));
      node(t).direct.add(id);
    }
  }
  return map;
}

/** 親タグのキー（`a/b` → `a`、最上位なら null） */
export const parentTagKey = (key) => (key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : null);

/** タグの末尾の階層の名前（`a/b` → `b`） */
export const leafTagName = (name) => String(name).split('/').pop();

const byName = (a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }) || a.key.localeCompare(b.key);

/**
 * サイドバーに出す木の行。expanded に入っているキーの子だけ展開する。
 * @returns {{key, name, label, count, depth, hasChildren, expanded}[]}
 */
export function tagTreeRows(summary, expanded = new Set()) {
  const children = new Map(); // 親キー（最上位は ''） -> 子の配列
  for (const t of summary.values()) {
    const p = parentTagKey(t.key) ?? '';
    if (!children.has(p)) children.set(p, []);
    children.get(p).push(t);
  }
  for (const list of children.values()) list.sort(byName);
  const rows = [];
  const walk = (parent, depth) => {
    for (const t of children.get(parent) || []) {
      const hasChildren = children.has(t.key);
      const open = hasChildren && expanded.has(t.key);
      rows.push({ key: t.key, name: t.name, label: leafTagName(t.name), count: t.all.size, depth, hasChildren, expanded: open });
      if (open) walk(t.key, depth + 1);
    }
  };
  walk('', 0);
  return rows;
}

// ---------- 補完 ----------

/**
 * カーソルの直前が `#タグの途中` なら、`#` の次の位置と入力中の文字列。補完を出さない状況なら null。
 * 行頭か空白の後の `#` だけ。フェンス付きコードブロックとインラインコードの中は出さない。query は 1 文字以上。
 */
export function detectTagTrigger(text, caret) {
  const head = String(text).slice(0, caret);
  const lineStart = head.lastIndexOf('\n') + 1;
  const line = head.slice(lineStart);
  const m = TRAILING_TAG_RE.exec(line);
  if (!m || !m[2] || m[2].length > 100) return null;
  const hashPos = m.index + m[1].length;
  if (((line.slice(0, hashPos).match(/`/g) || []).length) % 2 === 1) return null; // インラインコードの中
  let fence = null;
  for (const l of head.slice(0, lineStart).split('\n')) fence = fenceStep(l, fence).fence;
  if (fence) return null;
  return { start: lineStart + hashPos + 1, query: m[2] };
}

/** start から続くタグの文字の終わり（補完で置き換える範囲の末尾） */
export function tagWordEnd(text, start) {
  return start + LEADING_TAG_CHARS_RE.exec(String(text).slice(start))[0].length;
}

/**
 * 補完候補。ノートに直接付いているタグだけを、「前方一致（入れ子の各階層の前方一致も含む）→ 部分一致」、
 * それぞれ使っているノートの多い順に並べる。最大 limit 件。
 * @param {ReturnType<typeof summarizeTags>} summary
 * @param {string} query
 * @param {{excludeOnlyIn?: string}} [o] excludeOnlyIn: このノートにしか無い、query と同じタグは除く（入力中の文字列そのもの）
 * @returns {{key: string, name: string, count: number}[]}
 */
export function rankTagCompletions(summary, query, { excludeOnlyIn = null, limit = 20 } = {}) {
  const q = tagKey(String(query).trim());
  const rows = [];
  for (const t of summary.values()) {
    if (!t.direct.size) continue;
    if (excludeOnlyIn && t.key === q && t.direct.size === 1 && t.direct.has(excludeOnlyIn)) continue;
    let tier = 0;
    if (q) {
      if (t.key.startsWith(q) || t.key.split('/').some((seg) => seg.startsWith(q))) tier = 0;
      else if (t.key.includes(q)) tier = 1;
      else continue;
    }
    rows.push({ t, tier });
  }
  rows.sort((a, b) => a.tier - b.tier || b.t.direct.size - a.t.direct.size || byName(a.t, b.t));
  return rows.slice(0, limit).map(({ t }) => ({ key: t.key, name: t.name, count: t.direct.size }));
}

/** 検索欄の `#タグ` / `tag:タグ` / `tag:#タグ` ならタグ名、そうでなければ null */
export function parseTagQuery(input) {
  const m = /^(?:tag:\s*#?|#)(\S+)$/i.exec(String(input).trim());
  return m ? cleanTagName(m[1]) : null;
}
