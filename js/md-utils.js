// DOM に依存しない純粋関数群（node --test でテストする）

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

// リスト行: インデント / 記号 / (タスク) / 本文
const LIST_RE = /^(\s*)([-*+]|\d+[.)])[ \t]+(\[[ xX]\][ \t]+)?(.*)$/;
// 記号だけの行（"- " や "- [ ] " ）を判定するため、末尾スペースなしの形も許す
const LIST_EMPTY_RE = /^(\s*)([-*+]|\d+[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/;
const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])[ \t]+)\[([ xX])\](?=[ \t]|$)/;

/**
 * Enter を押したときの次行の扱いを決める。
 * @returns {null | {end: true} | {prefix: string}}
 *   null: リスト行ではない / {end:true}: 記号だけの空行（リストを終える） /
 *   {prefix}: 次の行の先頭に付ける文字列（インデント込み）
 */
export function continueList(lineText) {
  if (LIST_EMPTY_RE.test(lineText)) return { end: true };
  const m = LIST_RE.exec(lineText);
  if (!m) return null;
  const [, indent, marker, task, content] = m;
  if (content.trim() === '') return { end: true };
  let next = marker;
  const num = /^(\d+)([.)])$/.exec(marker);
  if (num) next = `${parseInt(num[1], 10) + 1}${num[2]}`;
  return { prefix: `${indent}${next} ${task ? '[ ] ' : ''}` };
}

/** タスク行なら [ ] と [x] を反転した行を返す。タスク行でなければ null。 */
export function toggleTaskAtLine(lineText) {
  const m = TASK_RE.exec(lineText);
  if (!m) return null;
  const mark = m[2] === ' ' ? 'x' : ' ';
  return `${m[1]}[${mark}]${lineText.slice(m[0].length)}`;
}

/** 行をタスク行にする。タスク行ならそのまま、普通のリスト行は記号を残してタスク化、それ以外は "- [ ] " を付ける。 */
export function toTaskLine(lineText) {
  if (TASK_RE.test(lineText)) return lineText;
  const m = /^(\s*)([-*+]|\d+[.)])[ \t]+(.*)$/.exec(lineText);
  if (m) return `${m[1]}${m[2]} [ ] ${m[3]}`;
  const bare = /^(\s*)(.*)$/.exec(lineText);
  return `${bare[1]}- [ ] ${bare[2]}`;
}

/** 箇条書きの付け外し。 */
export function toggleBulletLine(lineText) {
  const task = /^(\s*)(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?(.*)$/.exec(lineText);
  if (task) return `${task[1]}${task[2]}`;
  const bare = /^(\s*)(.*)$/.exec(lineText);
  return `${bare[1]}- ${bare[2]}`;
}

/** 見出し（# ）の付け外し。 */
export function toggleHeadingLine(lineText) {
  const m = /^#{1,6}[ \t]+(.*)$/.exec(lineText);
  if (m) return m[1];
  return `# ${lineText}`;
}

/** リスト行かどうか（Tab でインデントする対象） */
export function isListLine(lineText) {
  return LIST_RE.test(lineText) || LIST_EMPTY_RE.test(lineText);
}

const TASK_CAND_RE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+(.*)$/;
const LIST_MARKER_RE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])(?:\s|$)/;
const LINE_BREAK_RE = /\r\n|\r|\n/g;

/** marked のトークン列を再帰的にたどり、task な list_item の本文（先頭行）を描画順に集める */
export function collectTaskTexts(tokens, out = []) {
  for (const t of tokens || []) {
    if (!t || typeof t !== 'object') continue;
    if (t.type === 'list_item' && t.task === true) out.push(String(t.text ?? ''));
    if (Array.isArray(t.items)) collectTaskTexts(t.items, out);
    if (Array.isArray(t.tokens)) collectTaskTexts(t.tokens, out);
  }
  return out;
}

/**
 * タスク本文（collectTaskTexts の結果）を、ソースの行番号（0 始まり）に対応づける。
 * 前の一致の次の行から順に走査し、フェンスコード内・リスト外のインデントコード内の行は除く。
 * 行のチェックボックス後の本文（trim）が、タスク本文の先頭行（trim）と一致した行を採用する。
 * ひとつでも対応づけられなければ null（呼び出し側はチェックボックスを無効化する）。
 * @returns {number[] | null}
 */
export function findTaskLines(source, taskTexts) {
  const lines = String(source).split(LINE_BREAK_RE);
  const result = [];
  let pos = 0;
  let fence = null; // {ch, len}
  let listCtx = false;
  let cursor = 0; // lines を先頭から状態を進めながら読む位置
  const stripLead = (t) => t.replace(/^\[[ xX]\][ \t]+/, '');

  const advance = (i) => {
    // 行 i が「コードの中」かどうかを返しつつ、fence / listCtx の状態を i まで進める
    let inCode = false;
    for (; cursor <= i; cursor++) {
      const line = lines[cursor];
      const unq = line.replace(/^\s*(?:>\s*)*/, '');
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(unq);
      inCode = false;
      if (fence) {
        inCode = true;
        if (f && f[1][0] === fence.ch && f[1].length >= fence.len && /^ {0,3}[`~]+\s*$/.test(unq)) fence = null;
        continue;
      }
      if (f) {
        fence = { ch: f[1][0], len: f[1].length };
        inCode = true;
        continue;
      }
      if (line.trim() === '') continue;
      const indent = /^[ \t]*/.exec(line)[0].replace(/\t/g, '    ').length;
      if (LIST_MARKER_RE.test(line) && (indent < 4 || listCtx)) {
        listCtx = true;
      } else if (indent >= 4 && !listCtx) {
        inCode = true;
      } else if (indent < 4 && !LIST_MARKER_RE.test(line)) {
        listCtx = false;
      }
    }
    return inCode;
  };

  for (const text of taskTexts) {
    const want = String(text).split('\n')[0].trim();
    const wantAlt = stripLead(want).trim();
    let found = -1;
    for (let i = pos; i < lines.length; i++) {
      const inCode = advance(i);
      if (inCode) continue;
      const m = TASK_CAND_RE.exec(lines[i]);
      if (!m) continue;
      const got = m[1].trim();
      if (got === want || got === wantAlt) {
        found = i;
        break;
      }
    }
    if (found < 0) return null;
    result.push(found);
    pos = found + 1;
  }
  return result;
}

/** 指定した行（0 始まり）のチェックボックスだけを反転する。タスク行でなければ元のソースを返す。`>` やインデントは保つ。 */
export function toggleTaskOnLine(source, lineIndex) {
  const re = new RegExp(LINE_BREAK_RE.source, 'g');
  let start = 0;
  for (let i = 0; i < lineIndex; i++) {
    const m = re.exec(source);
    if (!m) return source;
    start = m.index + m[0].length;
  }
  re.lastIndex = start;
  const nl = re.exec(source);
  const end = nl ? nl.index : source.length;
  const line = source.slice(start, end);
  const m = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](?=\s|$)/.exec(line);
  if (!m) return source;
  const next = `${m[1]}[${m[2] === ' ' ? 'x' : ' '}]${line.slice(m[0].length)}`;
  return source.slice(0, start) + next + source.slice(end);
}

/** 行頭インデントを delta（正:増やす / 負:減らす）だけ変える。単位は2スペース。 */
export function indentLine(lineText, delta) {
  if (delta > 0) return ' '.repeat(2 * delta) + lineText;
  if (delta < 0) {
    let s = lineText;
    for (let i = 0; i < -delta; i++) {
      if (s.startsWith('\t')) s = s.slice(1);
      else if (s.startsWith('  ')) s = s.slice(2);
      else if (s.startsWith(' ')) s = s.slice(1);
    }
    return s;
  }
  return lineText;
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * 相対パスをルートからのセグメント配列に解決する。
 * baseSegments: ルートからノートのあるフォルダまでのフォルダ名配列。
 * 先頭 "/" はルート基準。"." は無視、".." は1つ戻る（ルートより上には行かない）。URL デコードする。
 */
export function resolveRelativePath(baseSegments, relPath) {
  let path = String(relPath).split(/[?#]/)[0];
  const out = path.startsWith('/') ? [] : [...baseSegments];
  for (const raw of path.split('/')) {
    if (raw === '' || raw === '.') continue;
    const seg = safeDecode(raw);
    if (seg === '.') continue;
    if (seg === '..') {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out;
}

/** `![[a.png|300]]` → {name:'a.png', width:300}。形式が違えば null。width が無ければ null。 */
export function parseObsidianEmbed(text) {
  const m = /^!\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]$/.exec(text.trim());
  if (!m) return null;
  let width = null;
  if (m[2] !== undefined) {
    const w = /^(\d+)(?:x\d+)?$/.exec(m[2].trim());
    if (w) width = parseInt(w[1], 10);
  }
  return { name: m[1].trim(), width };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** `Pasted image YYYYMMDDHHmmss.<ext>`。existingNames（配列 or Set）と被ったら -1, -2 … を付ける。 */
export function pastedImageName(date, ext, existingNames = []) {
  const taken = new Set(existingNames);
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const base = `Pasted image ${stamp}`;
  let name = `${base}.${ext}`;
  for (let i = 1; taken.has(name); i++) name = `${base}-${i}.${ext}`;
  return name;
}

/** `YYYY-MM-DD HH:mm`（ローカル時刻）。タイムスタンプ（ms）または Date を受ける。 */
export function formatDateTime(value) {
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `元の名前 (競合 YYYY-MM-DD HHmm).md` */
export function conflictFileName(name, date) {
  const base = name.replace(/\.md$/i, '');
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `${base} (競合 ${stamp}).md`;
}

/** フォルダ→名前順（日本語・数値順）に並べる（新しい配列を返す） */
export function sortEntries(files) {
  return [...files].sort((a, b) => {
    const fa = a.mimeType === FOLDER_MIME ? 0 : 1;
    const fb = b.mimeType === FOLDER_MIME ? 0 : 1;
    if (fa !== fb) return fa - fb;
    return a.name.localeCompare(b.name, 'ja', { numeric: true });
  });
}

/** サイドバーに表示するエントリか（フォルダ or .md。`.` 始まりと attachments フォルダは隠す） */
export function isVisibleEntry(entry) {
  if (entry.name.startsWith('.')) return false;
  if (entry.mimeType === FOLDER_MIME) return entry.name !== 'attachments';
  return /\.md$/i.test(entry.name);
}
