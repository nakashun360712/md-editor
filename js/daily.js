// デイリーノート。前半は DOM / Drive に依存しない純粋関数（テスト対象）、後半は Drive との接続部分。
// 仕様は docs/SPEC.md §11。
import { FOLDER_MIME } from './md-utils.js';

const WEEKDAYS = '日月火水木金土';
const pad2 = (n) => String(n).padStart(2, '0');

// ---------- 日付の整形 ----------

const FORMAT_TOKEN = /\[([^\]]*)\]|YYYY|YY|MM|M|DD|D|dddd|ddd/g;

/** moment.js 互換の最低限のトークンで整形する。`[ ]` で囲んだ文字は素通し */
export function formatDate(date, format) {
  return format.replace(FORMAT_TOKEN, (tok, literal) => {
    if (literal !== undefined) return literal;
    switch (tok) {
      case 'YYYY': return String(date.getFullYear()).padStart(4, '0');
      case 'YY': return pad2(date.getFullYear() % 100);
      case 'MM': return pad2(date.getMonth() + 1);
      case 'M': return String(date.getMonth() + 1);
      case 'DD': return pad2(date.getDate());
      case 'D': return String(date.getDate());
      case 'ddd': return WEEKDAYS[date.getDay()];
      case 'dddd': return `${WEEKDAYS[date.getDay()]}曜日`;
      default: return tok;
    }
  });
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&');

/** 日付の形式から、拡張子を除いたファイル名に一致する正規表現を作る */
export function formatToRegExp(format) {
  let out = '';
  let last = 0;
  for (const m of format.matchAll(FORMAT_TOKEN)) {
    out += escapeRegExp(format.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) {
      out += escapeRegExp(m[1]);
      continue;
    }
    switch (m[0]) {
      case 'YYYY': out += '\\d{4}'; break;
      case 'YY': case 'MM': case 'DD': out += '\\d{2}'; break;
      case 'M': case 'D': out += '\\d{1,2}'; break;
      case 'ddd': out += `[${WEEKDAYS}]`; break;
      case 'dddd': out += `[${WEEKDAYS}]曜日`; break;
      default: out += escapeRegExp(m[0]);
    }
  }
  out += escapeRegExp(format.slice(last));
  return new RegExp(`^${out}$`);
}

/**
 * 前日のノートを選ぶ。names はデイリーフォルダ直下のファイル名（`.md` 付き）。
 * 形式に一致し、今日の名前より辞書順で小さいもののうち最大のもの（`.md` 付きの名前を返す）。無ければ null。
 */
export function findPreviousDailyName(names, todayTitle, format) {
  const re = formatToRegExp(format);
  let best = null;
  let bestTitle = null;
  for (const name of names) {
    if (!/\.md$/i.test(name)) continue;
    const title = name.replace(/\.md$/i, '');
    if (!re.test(title) || !(title < todayTitle)) continue;
    if (bestTitle === null || title > bestTitle) {
      best = name;
      bestTitle = title;
    }
  }
  return best;
}

// ---------- 前日からの引き継ぎ ----------

/** `YYYYMMDD` / `YYYY-MM-DD` を UTC 日数に。合わなければ NaN */
export function dayNumber(date) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(date);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : NaN;
}

/** 「今日」の UTC 日数。ノート名が日付形式でなければ端末の今日の日付（now） */
function todayDayNumber(todayTitle, now) {
  const n = dayNumber(todayTitle);
  if (!Number.isNaN(n)) return n;
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
}

/** re に一致する行の次の行から、次の `# ` 行の手前までの行配列。見つからなければ [] */
export function extractSection(lines, re) {
  const s = lines.findIndex((l) => re.test(l));
  if (s < 0) return [];
  let e = lines.findIndex((l, i) => i > s && /^# /.test(l));
  if (e < 0) e = lines.length;
  return lines.slice(s + 1, e);
}

const DEADLINE_RE =
  /（\s*締め?切り?\s*[：:]?\s*(?:(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?|(\d{1,2})[/月](\d{1,2})日?)\s*[（(]?[月火水木金土日]?[）)]?\s*）/g;

/** 締切の表記ゆれを `（締切：YYYY-MM-DD 曜）` に揃える */
export function normalizeDeadline(line, todayTitle, now = new Date()) {
  const base = todayDayNumber(todayTitle, now);
  const noteYear = new Date(base * 86400000).getUTCFullYear();
  return line.replace(DEADLINE_RE, (label, y, m, d, m2, d2) => {
    let year = y ? +y : noteYear;
    const month = +(m || m2);
    const day = +(d || d2);
    // 年なしの日付が半年（180日）以上前になる場合は翌年とみなす
    if (!y && Date.UTC(year, month - 1, day) / 86400000 < base - 180) year += 1;
    const wd = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
    return `（締切：${year}-${pad2(month)}-${pad2(day)} ${wd}）`;
  });
}

/** 未完了タスク行の締切を、残り日数に応じて色付きの span で囲む */
export function highlightDeadline(line, todayTitle, now = new Date()) {
  const plain = normalizeDeadline(line.replace(/<span class="daily-deadline"[^>]*>([^<]*)<\/span>/g, '$1'), todayTitle, now);
  if (!/^\s*- \[ \]/.test(plain)) return plain;
  const today = todayDayNumber(todayTitle, now);
  return plain.replace(/（締切：(\d{4}-\d{2}-\d{2})[^）]*）/g, (label, date) => {
    const remaining = dayNumber(date) - today;
    const color = remaining <= 0 ? 'red' : remaining === 1 ? 'orange' : remaining <= 3 ? 'yellow' : null;
    if (!color) return label;
    const weight = remaining <= 1 ? ' font-weight: 700;' : '';
    return `<span class="daily-deadline" style="color: var(--color-${color});${weight}">${label}</span>`;
  });
}

/** 前日の本文（無ければ null）から、テンプレート変数 {heavy, todo, shop, prevLog} を作る */
export function buildDailyVars(prevText, todayTitle, now = new Date()) {
  const vars = { heavy: '', todo: '', shop: '', prevLog: '' };
  if (prevText == null) return vars;
  const lines = prevText.split('\n');
  const carry = (re) =>
    extractSection(lines, re)
      .filter((l) => !/^\s*- \[[xX]\]/.test(l))
      .map((l) => highlightDeadline(l, todayTitle, now))
      .join('\n')
      .trim();
  vars.heavy = carry(/^# Heavy Tasks?\s*$/i);
  vars.todo = carry(/^# To do/);
  vars.shop = carry(/^# 買い物リスト/);
  const log = extractSection(lines, /^# 活動記録/);
  const i = log.findIndex((l) => /^## 当日/.test(l));
  vars.prevLog = (i >= 0 ? log.slice(i + 1) : log)
    .filter((l) => !/^\s*-\s*$/.test(l))
    .join('\n')
    .trim();
  return vars;
}

// ---------- テンプレート ----------

function unescapeLiteral(body) {
  return body.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
}

/** `<% 式 %>` の式を評価する。対応外なら null */
function evalExpression(expr, vars, title, now) {
  const e = expr.trim();
  if (e === 'tp.file.title') return title;
  let m = /^tp\.date\.now\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*\)$/.exec(e);
  if (m) return formatDate(now, unescapeLiteral(m[1] !== undefined ? m[1] : m[2]));
  m = /^([A-Za-z_$][\w$]*)(?:\s*\|\|\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'))?$/.exec(e);
  if (m && Object.prototype.hasOwnProperty.call(vars, m[1])) {
    const value = vars[m[1]];
    if (value) return value;
    const def = m[2] !== undefined ? m[2] : m[3];
    return def !== undefined ? unescapeLiteral(def) : value;
  }
  return null;
}

/**
 * Templater 書式のテンプレートを展開する。
 * `<%* %>` は実行せず取り除く。`<% 式 %>` は対応する式だけ値を入れ、他は空文字にして unsupported を立てる。
 * 空白制御：`-%>` は直後の改行1つ、`<%-` は直前の改行1つ、`_%>` / `<%_` は直後/直前の空白すべてを取り除く。
 * @returns {{text: string, unsupported: boolean}}
 */
export function renderDailyTemplate(template, { vars = {}, title = '', now = new Date() } = {}) {
  const tag = /<%([-_]?)(\*?)([\s\S]*?)([-_]?)%>/g;
  let out = '';
  let last = 0;
  let unsupported = false;
  let after = ''; // 直前のタグの閉じ側の空白制御（'-' / '_' / ''）
  const takeLiteral = (s) => (after === '-' ? s.replace(/^\r?\n/, '') : after === '_' ? s.replace(/^\s+/, '') : s);
  for (const m of template.matchAll(tag)) {
    out += takeLiteral(template.slice(last, m.index));
    last = m.index + m[0].length;
    const [, openCtl, star, body, closeCtl] = m;
    if (openCtl === '-') out = out.replace(/\r?\n$/, '');
    else if (openCtl === '_') out = out.replace(/\s+$/, '');
    if (!star) {
      const v = evalExpression(body, vars, title, now);
      if (v === null) unsupported = true;
      else out += v;
    }
    after = closeCtl;
  }
  out += takeLiteral(template.slice(last));
  return { text: out, unsupported };
}

// ---------- 設定 ----------

export const DAILY_DEFAULTS = { folder: 'Daily', format: 'YYYY-MM-DD', template: '' };

const normPath = (p) => String(p || '').split('/').filter(Boolean).join('/');
const withMd = (p) => (p && !/\.md$/i.test(p) ? `${p}.md` : p);

/** 設定を決める。優先順位：ユーザーの上書き（空欄は無視） > .obsidian/daily-notes.json > 既定値 */
export function resolveDailySettings(vault = {}, override = {}) {
  const pick = (key) => {
    const o = typeof override[key] === 'string' ? override[key].trim() : '';
    if (o) return o;
    const v = typeof vault[key] === 'string' ? vault[key].trim() : '';
    return v || DAILY_DEFAULTS[key];
  };
  const template = normPath(pick('template'));
  return {
    folder: normPath(pick('folder')),
    format: pick('format'),
    template: template ? withMd(template) : '',
  };
}

/** `.obsidian/daily-notes.json` の中身から {folder, format, template} を取り出す（壊れていれば {}） */
export function parseVaultDailyConfig(text) {
  try {
    const j = JSON.parse(text);
    if (!j || typeof j !== 'object') return {};
    const out = {};
    for (const k of ['folder', 'format', 'template']) if (typeof j[k] === 'string') out[k] = j[k];
    return out;
  } catch {
    return {};
  }
}

// ---------- Drive との接続 ----------

/** ルートからの相対パスのフォルダを探す。create なら無ければ作る。見つからなければ null */
async function resolveFolder(drive, rootId, path, { create = false, touched = null } = {}) {
  let cur = rootId;
  for (const part of normPath(path).split('/').filter(Boolean)) {
    let next = await drive.findChild(cur, part, { folder: true });
    if (!next) {
      if (!create) return null;
      next = await drive.createFolder(cur, part);
      if (touched) touched.add(cur);
    }
    cur = next.id;
  }
  return cur;
}

/** ルートからの相対パスのファイルを探す。無ければ null */
async function resolveFile(drive, rootId, path) {
  const parts = normPath(path).split('/').filter(Boolean);
  if (!parts.length) return null;
  const name = parts.pop();
  const folderId = await resolveFolder(drive, rootId, parts.join('/'));
  return folderId ? drive.findChild(folderId, name) : null;
}

/** ルート直下の `.obsidian/daily-notes.json` を読む。無い・壊れていれば {} */
export async function readVaultDailyConfig(drive, rootId) {
  try {
    const f = await resolveFile(drive, rootId, '.obsidian/daily-notes.json');
    return f ? parseVaultDailyConfig(await drive.readText(f.id)) : {};
  } catch {
    return {};
  }
}

/**
 * 今日のデイリーノートを探し、無ければ作る。
 * @param {object} o
 * @param {object} o.drive drive.js / mock-drive.js
 * @param {string} o.rootId
 * @param {{folder: string, format: string, template: string}} o.settings resolveDailySettings の結果
 * @param {Date} [o.now]
 * @returns {Promise<{entry: object, created: boolean, folderId: string, refresh: string[], templateMissing: string|null, unsupported: boolean}>}
 *   refresh は新しく中身が増えたフォルダの ID（ツリーの再読み込み用）
 */
export async function ensureDailyNote({ drive, rootId, settings, now = new Date() }) {
  const title = formatDate(now, settings.format);
  const name = `${title}.md`;
  const touched = new Set();
  const folderId = await resolveFolder(drive, rootId, settings.folder, { create: true, touched });
  const result = { entry: null, created: false, folderId, refresh: [], templateMissing: null, unsupported: false };

  const existing = await drive.findChild(folderId, name);
  if (existing) {
    result.entry = existing;
    return result;
  }

  let text = '';
  if (settings.template) {
    const tpl = await resolveFile(drive, rootId, settings.template);
    if (!tpl) {
      result.templateMissing = settings.template;
    } else {
      const children = await drive.listChildren(folderId);
      const prevName = findPreviousDailyName(
        children.filter((c) => c.mimeType !== FOLDER_MIME).map((c) => c.name),
        title,
        settings.format,
      );
      const prev = prevName && children.find((c) => c.name === prevName);
      const vars = buildDailyVars(prev ? await drive.readText(prev.id) : null, title, now);
      const r = renderDailyTemplate(await drive.readText(tpl.id), { vars, title, now });
      text = r.text;
      result.unsupported = r.unsupported;
    }
  }

  // 作成直前にもう一度確認する（別の端末や連打で先に作られていたらそれを使う）
  const again = await drive.findChild(folderId, name);
  if (again) {
    result.entry = again;
    return result;
  }
  result.entry = await drive.createText(folderId, name, text);
  result.created = true;
  touched.add(folderId);
  result.refresh = [...touched];
  return result;
}
