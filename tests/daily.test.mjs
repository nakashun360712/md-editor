import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDate, formatToRegExp, findPreviousDailyName, dayNumber, extractSection, normalizeDeadline,
  highlightDeadline, buildDailyVars, renderDailyTemplate, resolveDailySettings, parseVaultDailyConfig,
  ensureDailyNote, readVaultDailyConfig,
} from '../js/daily.js';
import { FOLDER_MIME } from '../js/md-utils.js';

// 以下のテキストはすべてテスト用に作った架空の内容。
const NOW = new Date(2026, 11, 7); // 2026-12-07（月）
const T = '20261207';

test('formatDate: トークン', () => {
  assert.equal(formatDate(NOW, 'YYYYMMDD'), '20261207');
  assert.equal(formatDate(NOW, 'YYYY-MM-DD'), '2026-12-07');
  assert.equal(formatDate(NOW, 'YY/M/D'), '26/12/7');
  assert.equal(formatDate(NOW, 'YYYY年M月D日（ddd）'), '2026年12月7日（月）');
  assert.equal(formatDate(NOW, 'dddd'), '月曜日');
  assert.equal(formatDate(new Date(2026, 0, 3), 'YYYY-MM-DD ddd'), '2026-01-03 土');
});

test('formatDate: [ ] は素通し、その他の文字はそのまま', () => {
  assert.equal(formatDate(NOW, '[YYYY]-MM'), 'YYYY-12');
  assert.equal(formatDate(NOW, 'YYYY[年]MM [DD]'), '2026年12 DD');
  assert.equal(formatDate(NOW, 'abc'), 'abc');
});

test('formatToRegExp: 一致と不一致', () => {
  const re = formatToRegExp('YYYYMMDD');
  assert.ok(re.test('20261207'));
  assert.ok(!re.test('2026127'));
  assert.ok(!re.test('20261207x'));
  const re2 = formatToRegExp('YYYY-MM-DD');
  assert.ok(re2.test('2026-12-07'));
  assert.ok(!re2.test('20261207'));
  const re3 = formatToRegExp('YYYY/M/D');
  assert.ok(re3.test('2026/1/5'));
  assert.ok(re3.test('2026/12/25'));
  assert.ok(!re3.test('2026/123/5'));
  assert.ok(formatToRegExp('YYYY.MM.DD (ddd)').test('2026.12.07 (月)'));
  assert.ok(!formatToRegExp('YYYY.MM.DD').test('2026x12x07'));
  assert.ok(formatToRegExp('YY-MM-DD[ memo]').test('26-12-07 memo'));
});

test('findPreviousDailyName: 今日より小さい最大のものを選ぶ', () => {
  const names = ['20261201.md', '20261204.md', '20261207.md', '20261208.md', 'memo.md', '20261205.txt', '2026-12-06.md'];
  assert.equal(findPreviousDailyName(names, T, 'YYYYMMDD'), '20261204.md');
  assert.equal(findPreviousDailyName(names, '20261201', 'YYYYMMDD'), null);
  assert.equal(findPreviousDailyName([], T, 'YYYYMMDD'), null);
  assert.equal(findPreviousDailyName(names, '2026-12-07', 'YYYY-MM-DD'), '2026-12-06.md');
});

test('dayNumber', () => {
  assert.equal(dayNumber('2026-12-08') - dayNumber('20261207'), 1);
  assert.ok(Number.isNaN(dayNumber('12/07')));
});

test('extractSection: 次の h1 の手前まで', () => {
  const lines = ['# A', 'a1', '## sub', 'a2', '# B', 'b1'];
  assert.deepEqual(extractSection(lines, /^# A/), ['a1', '## sub', 'a2']);
  assert.deepEqual(extractSection(lines, /^# B/), ['b1']);
  assert.deepEqual(extractSection(lines, /^# C/), []);
});

test('normalizeDeadline: 表記ゆれ', () => {
  assert.equal(normalizeDeadline('- [ ] x（締切 12/10）', T), '- [ ] x（締切：2026-12-10 木）');
  assert.equal(normalizeDeadline('- [ ] x（締め切り：2026-11-25）', T), '- [ ] x（締切：2026-11-25 水）');
  assert.equal(normalizeDeadline('- [ ] x（締切：2026/11/25（水））', T), '- [ ] x（締切：2026-11-25 水）');
  assert.equal(normalizeDeadline('- [ ] x（締切2026年12月9日）', T), '- [ ] x（締切：2026-12-09 水）');
  assert.equal(normalizeDeadline('- [ ] x（締切 12月9日 水）', T), '- [ ] x（締切：2026-12-09 水）');
  assert.equal(normalizeDeadline('- [ ] x（締切：12/9(水)）', T), '- [ ] x（締切：2026-12-09 水）');
  assert.equal(normalizeDeadline('（締切 1/5）と（締切 12/8）', T), '（締切：2027-01-05 火）と（締切：2026-12-08 火）');
});

test('normalizeDeadline: 年なしは180日以上前なら翌年', () => {
  // 20261207 のちょうど 180 日前は 2026-06-10（Templater テンプレートと同じく「180日より前」から翌年扱い）
  assert.equal(normalizeDeadline('（締切 6/10）', T), '（締切：2026-06-10 水）');
  assert.equal(normalizeDeadline('（締切 6/11）', T), '（締切：2026-06-11 木）');
  assert.equal(normalizeDeadline('（締切 6/9）', T), '（締切：2027-06-09 水）');
  assert.equal(normalizeDeadline('（締切 6/8）', T), '（締切：2027-06-08 火）');
  // 年あり表記は繰り上げない
  assert.equal(normalizeDeadline('（締切：2026-01-05）', T), '（締切：2026-01-05 月）');
});

test('normalizeDeadline: 対象外の文字列はそのまま', () => {
  assert.equal(normalizeDeadline('- [ ] 締切は12/10です', T), '- [ ] 締切は12/10です');
});

test('normalizeDeadline: ノート名が日付でなければ端末の今日を使う', () => {
  assert.equal(normalizeDeadline('（締切 1/5）', 'memo', NOW), '（締切：2027-01-05 火）');
});

const task = (d) => `- [ ] 提出（締切：${d}）`;
const span = (color, bold, label) =>
  `<span class="daily-deadline" style="color: var(--color-${color});${bold ? ' font-weight: 700;' : ''}">${label}</span>`;

test('highlightDeadline: 色分け', () => {
  assert.equal(highlightDeadline(task('2026-12-06 日'), T), `- [ ] 提出${span('red', true, '（締切：2026-12-06 日）')}`);
  assert.equal(highlightDeadline(task('2026-12-07 月'), T), `- [ ] 提出${span('red', true, '（締切：2026-12-07 月）')}`);
  assert.equal(highlightDeadline(task('2026-12-08 火'), T), `- [ ] 提出${span('orange', true, '（締切：2026-12-08 火）')}`);
  assert.equal(highlightDeadline(task('2026-12-09 水'), T), `- [ ] 提出${span('yellow', false, '（締切：2026-12-09 水）')}`);
  assert.equal(highlightDeadline(task('2026-12-10 木'), T), `- [ ] 提出${span('yellow', false, '（締切：2026-12-10 木）')}`);
  assert.equal(highlightDeadline(task('2026-12-11 金'), T), task('2026-12-11 金'));
});

test('highlightDeadline: 完了タスクと非タスク行は色を付けない', () => {
  assert.equal(highlightDeadline('- [x] 提出（締切：2026-12-06 日）', T), '- [x] 提出（締切：2026-12-06 日）');
  assert.equal(highlightDeadline('メモ（締切：2026-12-06 日）', T), 'メモ（締切：2026-12-06 日）');
});

test('highlightDeadline: 表記ゆれも整えてから色を付ける', () => {
  assert.equal(highlightDeadline('- [ ] 提出（締切 12/8）', T), `- [ ] 提出${span('orange', true, '（締切：2026-12-08 火）')}`);
});

test('highlightDeadline: 既存の span は戻してから付け直す（日付が進むと色が変わる）', () => {
  const old = `- [ ] 提出${span('yellow', false, '（締切：2026-12-09 水）')}`;
  assert.equal(highlightDeadline(old, T), old);
  assert.equal(highlightDeadline(old, '20261208'), `- [ ] 提出${span('orange', true, '（締切：2026-12-09 水）')}`);
  assert.equal(highlightDeadline(old, '20261212'), `- [ ] 提出${span('red', true, '（締切：2026-12-09 水）')}`);
  // 完了にした行は span が外れる
  const done = old.replace('- [ ]', '- [x]');
  assert.equal(highlightDeadline(done, T), '- [x] 提出（締切：2026-12-09 水）');
});

const PREV = [
  '#DailyNote',
  '# Heavy Tasks',
  '- [ ] 重い作業（締切 12/8）',
  '- [x] 終わった作業',
  '  - [X] 終わった子',
  '# To do',
  '- [ ] 連絡する',
  '- [x] 済んだ',
  '',
  '# 買い物リスト',
  '- [ ] 牛乳',
  '# 活動記録',
  '## 前日',
  '- 古い行',
  '## 当日',
  '- ',
  '- 作業した',
  '-',
  '  - 子項目',
  '',
].join('\n');

test('buildDailyVars: 各変数', () => {
  const v = buildDailyVars(PREV, T);
  assert.equal(v.heavy, `- [ ] 重い作業${span('orange', true, '（締切：2026-12-08 火）')}`);
  assert.equal(v.todo, '- [ ] 連絡する');
  assert.equal(v.shop, '- [ ] 牛乳');
  assert.equal(v.prevLog, '- 作業した\n  - 子項目');
});

test('buildDailyVars: 当日見出しが無ければ活動記録の全体、前日が無ければ全部空', () => {
  const v = buildDailyVars('# 活動記録\n- a\n-\n- b\n', T);
  assert.equal(v.prevLog, '- a\n- b');
  assert.deepEqual(buildDailyVars(null, T), { heavy: '', todo: '', shop: '', prevLog: '' });
  assert.equal(buildDailyVars('# Heavy Task\n- [ ] x\n', T).heavy, '- [ ] x');
  assert.equal(buildDailyVars('# heavy tasks   \n- [ ] y\n', T).heavy, '- [ ] y');
});

const R = (tpl, vars = {}, title = T) => renderDailyTemplate(tpl, { vars, title, now: NOW });

test('renderDailyTemplate: 変数・既定値', () => {
  assert.deepEqual(R('a<% heavy %>b', { heavy: 'X' }), { text: 'aXb', unsupported: false });
  assert.equal(R('<% heavy || "- [ ] " %>', { heavy: '' }).text, '- [ ] ');
  assert.equal(R('<% heavy || "- [ ] " %>', { heavy: 'X' }).text, 'X');
  assert.equal(R("<% heavy || '- ' %>", { heavy: '' }).text, '- ');
  assert.equal(R('<% heavy %>', { heavy: '' }).text, '');
});

test('renderDailyTemplate: 既定値のエスケープ', () => {
  assert.equal(R('<% todo || "a\\nb" %>', { todo: '' }).text, 'a\nb');
  assert.equal(R('<% todo || "say \\"hi\\"" %>', { todo: '' }).text, 'say "hi"');
  assert.equal(R("<% todo || 'it\\'s' %>", { todo: '' }).text, "it's");
  assert.equal(R('<% todo || "a || b" %>', { todo: '' }).text, 'a || b');
});

test('renderDailyTemplate: tp.file.title / tp.date.now', () => {
  assert.equal(R('<% tp.file.title %>').text, T);
  assert.equal(R('<% tp.date.now("YYYY-MM-DD ddd") %>').text, '2026-12-07 月');
  assert.equal(R("<% tp.date.now('M/D') %>").text, '12/7');
});

test('renderDailyTemplate: 対応外の式は空文字 + 警告フラグ', () => {
  assert.deepEqual(R('a<% foo() %>b'), { text: 'ab', unsupported: true });
  assert.deepEqual(R('<% unknownVar %>x'), { text: 'x', unsupported: true });
  assert.deepEqual(R('<% tp.date.tomorrow() %>'), { text: '', unsupported: true });
  assert.equal(R('<% heavy %>', { heavy: 'ok' }).unsupported, false);
});

test('renderDailyTemplate: <%* %> は実行せず取り除く', () => {
  const r = R('A<%* const x = 1; await foo(); %>B', {});
  assert.deepEqual(r, { text: 'AB', unsupported: false });
  assert.equal(R('<%*\nconst a = "%";\n_%>\nx').text, 'x');
});

test('renderDailyTemplate: 空白制御', () => {
  assert.equal(R('<%* 1 -%>\nbody').text, 'body');
  assert.equal(R('<%* 1 -%>\n\nbody').text, '\nbody');
  assert.equal(R('<%* 1 %>\nbody').text, '\nbody');
  assert.equal(R('a\n<%- heavy %>', { heavy: 'X' }).text, 'aX');
  assert.equal(R('a\n\n<%- heavy %>', { heavy: 'X' }).text, 'a\nX');
  assert.equal(R('a\n  \n<%_ heavy %>', { heavy: 'X' }).text, 'aX');
  assert.equal(R('<% heavy _%>  \n\n  z', { heavy: 'X' }).text, 'Xz');
  assert.equal(R('<% heavy -%>\r\nz', { heavy: 'X' }).text, 'Xz');
  assert.equal(R('<% heavy -%>  \nz', { heavy: 'X' }).text, 'X  \nz');
});

test('renderDailyTemplate: タグが無いテンプレートはそのまま', () => {
  assert.deepEqual(R('# 見出し\n\n本文\n'), { text: '# 見出し\n\n本文\n', unsupported: false });
});

test('resolveDailySettings: 上書き > vault > 既定値', () => {
  assert.deepEqual(resolveDailySettings({}, {}), { folder: 'Daily', format: 'YYYY-MM-DD', template: '' });
  const vault = { folder: '/Notes/Daily/', format: 'YYYYMMDD', template: 'templates/Daily Note Template' };
  assert.deepEqual(resolveDailySettings(vault, {}), { folder: 'Notes/Daily', format: 'YYYYMMDD', template: 'templates/Daily Note Template.md' });
  assert.deepEqual(
    resolveDailySettings(vault, { folder: 'J', format: '', template: 'x.md' }),
    { folder: 'J', format: 'YYYYMMDD', template: 'x.md' },
  );
});

test('parseVaultDailyConfig', () => {
  assert.deepEqual(parseVaultDailyConfig('{"format":"YYYYMMDD","folder":"Daily","template":"t","x":1}'), { format: 'YYYYMMDD', folder: 'Daily', template: 't' });
  assert.deepEqual(parseVaultDailyConfig('not json'), {});
  assert.deepEqual(parseVaultDailyConfig('null'), {});
});

// ---- Drive 接続部分（簡易フェイク） ----
function fakeDrive(files) {
  // files: { id: {name, parent, folder?, text?} }
  let seq = 0;
  const entry = (id) => {
    const f = files[id];
    return { id, name: f.name, parents: [f.parent], mimeType: f.folder ? FOLDER_MIME : 'text/markdown' };
  };
  return {
    files,
    async findChild(parent, name, { folder = false } = {}) {
      const id = Object.keys(files).find((i) => files[i].parent === parent && files[i].name === name && !!files[i].folder === folder);
      return id ? entry(id) : null;
    },
    async listChildren(parent) {
      return Object.keys(files).filter((i) => files[i].parent === parent).map(entry);
    },
    async readText(id) { return files[id].text; },
    async createFolder(parent, name) { const id = `n${++seq}`; files[id] = { name, parent, folder: true }; return entry(id); },
    async createText(parent, name, text) { const id = `n${++seq}`; files[id] = { name, parent, text }; return entry(id); },
  };
}

test('ensureDailyNote: フォルダ・ファイルを作り、前日から引き継ぐ', async () => {
  const drive = fakeDrive({
    t: { name: 'templates', parent: 'root', folder: true },
    tpl: { name: 'T.md', parent: 't', text: '<%* const x = 1; -%>\n# {<% tp.file.title %>}\n<% todo || "- [ ] " %>' },
    d: { name: 'Daily', parent: 'root', folder: true },
    p: { name: '20261204.md', parent: 'd', text: '# To do\n- [ ] 続き\n- [x] 済\n' },
  });
  const settings = resolveDailySettings({ format: 'YYYYMMDD', folder: 'Daily', template: 'templates/T' });
  const r = await ensureDailyNote({ drive, rootId: 'root', settings, now: NOW });
  assert.equal(r.created, true);
  assert.equal(r.entry.name, '20261207.md');
  assert.equal(drive.files[r.entry.id].text, '# {20261207}\n- [ ] 続き');
  // 2回目は作らず既存を返す
  const r2 = await ensureDailyNote({ drive, rootId: 'root', settings, now: NOW });
  assert.equal(r2.created, false);
  assert.equal(r2.entry.id, r.entry.id);
});

test('ensureDailyNote: フォルダが無ければ作る / テンプレートが無ければ空で作って通知', async () => {
  const drive = fakeDrive({});
  const settings = resolveDailySettings({}, { folder: 'A/B', template: 'nothing' });
  const r = await ensureDailyNote({ drive, rootId: 'root', settings, now: NOW });
  assert.equal(r.created, true);
  assert.equal(r.entry.name, '2026-12-07.md');
  assert.equal(drive.files[r.entry.id].text, '');
  assert.equal(r.templateMissing, 'nothing.md');
  assert.ok(r.refresh.includes('root'));
  const a = await drive.findChild('root', 'A', { folder: true });
  assert.ok(await drive.findChild(a.id, 'B', { folder: true }));
});

test('readVaultDailyConfig: .obsidian/daily-notes.json を読む / 無ければ {}', async () => {
  const drive = fakeDrive({
    o: { name: '.obsidian', parent: 'root', folder: true },
    j: { name: 'daily-notes.json', parent: 'o', text: '{"format":"YYYYMMDD","folder":"Daily","template":"t/T"}' },
  });
  assert.deepEqual(await readVaultDailyConfig(drive, 'root'), { format: 'YYYYMMDD', folder: 'Daily', template: 't/T' });
  assert.deepEqual(await readVaultDailyConfig(fakeDrive({}), 'root'), {});
});
