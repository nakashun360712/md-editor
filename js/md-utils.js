// DOM に依存しない純粋関数群（node --test でテストする）

export const FOLDER_MIME = 'application/vnd.google-apps.folder';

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

/**
 * フェンスコードブロック（``` / ~~~）の外にあるタスク行を、n 番目（0 始まり）だけ反転する。
 * 範囲外なら元のソースをそのまま返す。
 */
export function toggleNthTask(source, n) {
  const lines = source.split('\n');
  let fence = null; // {ch, len}
  let count = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.ch && f[1].length >= fence.len && /^ {0,3}[`~]+\s*$/.test(line)) {
        fence = null;
      }
      continue;
    }
    if (f) {
      fence = { ch: f[1][0], len: f[1].length };
      continue;
    }
    if (TASK_RE.test(line)) {
      if (count === n) {
        lines[i] = toggleTaskAtLine(line);
        return lines.join('\n');
      }
      count++;
    }
  }
  return source;
}

/** フェンス外のタスク行の数 */
export function countTasks(source) {
  let n = 0;
  while (toggleNthTask(source, n) !== source) n++;
  return n;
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
