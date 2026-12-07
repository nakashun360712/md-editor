import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  continueList, toggleTaskAtLine, toTaskLine, toggleBulletLine, toggleHeadingLine,
  toggleTaskOnLine, collectTaskTexts, findTaskLines, indentLine, resolveRelativePath, parseObsidianEmbed,
  pastedImageName, conflictFileName, formatDateTime, sortEntries, isVisibleEntry, isListLine, FOLDER_MIME,
} from '../js/md-utils.js';

test('continueList: 箇条書き・番号・タスク', () => {
  assert.deepEqual(continueList('- foo'), { prefix: '- ' });
  assert.deepEqual(continueList('* foo'), { prefix: '* ' });
  assert.deepEqual(continueList('  - foo'), { prefix: '  - ' });
  assert.deepEqual(continueList('1. foo'), { prefix: '2. ' });
  assert.deepEqual(continueList('9. foo'), { prefix: '10. ' });
  assert.deepEqual(continueList('3) foo'), { prefix: '4) ' });
  assert.deepEqual(continueList('- [ ] foo'), { prefix: '- [ ] ' });
  assert.deepEqual(continueList('- [x] foo'), { prefix: '- [ ] ' });
  assert.deepEqual(continueList('    1. [X] foo'), { prefix: '    2. [ ] ' });
});

test('continueList: 空の記号行はリスト終了、通常行は null', () => {
  assert.deepEqual(continueList('- '), { end: true });
  assert.deepEqual(continueList('-'), { end: true });
  assert.deepEqual(continueList('  * '), { end: true });
  assert.deepEqual(continueList('1. '), { end: true });
  assert.deepEqual(continueList('- [ ] '), { end: true });
  assert.deepEqual(continueList('- [x]'), { end: true });
  assert.equal(continueList('foo'), null);
  assert.equal(continueList(''), null);
  assert.equal(continueList('-foo'), null);
  assert.equal(continueList('**bold**'), null);
});

test('toggleTaskAtLine', () => {
  assert.equal(toggleTaskAtLine('- [ ] a'), '- [x] a');
  assert.equal(toggleTaskAtLine('- [x] a'), '- [ ] a');
  assert.equal(toggleTaskAtLine('  * [X] a'), '  * [ ] a');
  assert.equal(toggleTaskAtLine('1. [ ] a'), '1. [x] a');
  assert.equal(toggleTaskAtLine('- a'), null);
  assert.equal(toggleTaskAtLine('plain'), null);
  assert.equal(toggleTaskAtLine('- [ ]a'), null);
});

test('toTaskLine', () => {
  assert.equal(toTaskLine('hello'), '- [ ] hello');
  assert.equal(toTaskLine(''), '- [ ] ');
  assert.equal(toTaskLine('  hello'), '  - [ ] hello');
  assert.equal(toTaskLine('- hello'), '- [ ] hello');
  assert.equal(toTaskLine('  * hello'), '  * [ ] hello');
  assert.equal(toTaskLine('1. hello'), '1. [ ] hello');
  assert.equal(toTaskLine('- [x] hello'), '- [x] hello');
});

test('toggleBulletLine / toggleHeadingLine', () => {
  assert.equal(toggleBulletLine('foo'), '- foo');
  assert.equal(toggleBulletLine('- foo'), 'foo');
  assert.equal(toggleBulletLine('- [ ] foo'), 'foo');
  assert.equal(toggleHeadingLine('foo'), '# foo');
  assert.equal(toggleHeadingLine('# foo'), 'foo');
  assert.equal(toggleHeadingLine('## foo'), 'foo');
});

test('isListLine', () => {
  assert.equal(isListLine('- a'), true);
  assert.equal(isListLine('  1. a'), true);
  assert.equal(isListLine('- '), true);
  assert.equal(isListLine('abc'), false);
});

test('toggleTaskOnLine: 行だけを反転し、> とインデントを保つ', () => {
  const src = '- [ ] a\n> - [x] q\n  1. [ ] n\ntext [ ]';
  assert.equal(toggleTaskOnLine(src, 0), '- [x] a\n> - [x] q\n  1. [ ] n\ntext [ ]');
  assert.equal(toggleTaskOnLine(src, 1), '- [ ] a\n> - [ ] q\n  1. [ ] n\ntext [ ]');
  assert.equal(toggleTaskOnLine(src, 2), '- [ ] a\n> - [x] q\n  1. [x] n\ntext [ ]');
  assert.equal(toggleTaskOnLine(src, 3), src);
  assert.equal(toggleTaskOnLine(src, 9), src);
  assert.equal(toggleTaskOnLine('- [ ]\tA\r\n- [ ] B', 1), '- [ ]\tA\r\n- [x] B');
  assert.equal(toggleTaskOnLine('- [ ]\tA', 0), '- [x]\tA');
});

test('collectTaskTexts: トークンを再帰的にたどる', () => {
  const tokens = [
    { type: 'list', items: [
      { type: 'list_item', task: true, text: 'a', tokens: [{ type: 'list', items: [{ type: 'list_item', task: true, text: 'a1', tokens: [] }] }] },
      { type: 'list_item', task: false, text: 'x', tokens: [] },
    ] },
    { type: 'blockquote', tokens: [{ type: 'list', items: [{ type: 'list_item', task: true, text: 'q\nmore', tokens: [] }] }] },
  ];
  assert.deepEqual(collectTaskTexts(tokens), ['a', 'a1', 'q\nmore']);
});

test('findTaskLines: 基本・ネスト・番号付き', () => {
  const src = '- [ ] a\n  - [x] b\n1. [ ] c\ntext';
  assert.deepEqual(findTaskLines(src, ['a', 'b', 'c']), [0, 1, 2]);
});

test('findTaskLines: 引用内のタスク', () => {
  const src = '> - [ ] quoted\n\n- [ ] A\n- [ ] B\n';
  assert.deepEqual(findTaskLines(src, ['quoted', 'A', 'B']), [0, 2, 3]);
});

test('findTaskLines: 空の - [ ] はタスクでないので飛ばす', () => {
  const src = '- [ ]\n- [ ] A\n- [ ] B\n';
  assert.deepEqual(findTaskLines(src, ['A', 'B']), [1, 2]);
});

test('findTaskLines: フェンス内のタスク行は対応づけない', () => {
  const src = ['- [ ] a', '```', '- [ ] code', '```', '- [ ] b', '~~~md', '- [ ] code2', '~~~', '- [ ] c'].join('\n');
  assert.deepEqual(findTaskLines(src, ['a', 'b', 'c']), [0, 4, 8]);
  assert.deepEqual(findTaskLines('````\n```\n- [ ] x\n````\n- [ ] y', ['y']), [4]);
  // フェンス内の行と同じ本文でも、フェンス内は選ばれない
  assert.deepEqual(findTaskLines('```\n- [ ] A\n```\n- [ ] A', ['A']), [3]);
});

test('findTaskLines: リスト外のインデントコード内は対応づけない', () => {
  const src = 'para\n\n    - [ ] A\n\n- [ ] A\n';
  assert.deepEqual(findTaskLines(src, ['A']), [4]);
});

test('findTaskLines: チェックボックス直後のタブ', () => {
  const src = '- [ ]\tA\n- [ ] B\n';
  assert.deepEqual(findTaskLines(src, ['A', 'B']), [0, 1]);
  assert.deepEqual(findTaskLines(src, ['B']), [1]);
});

test('findTaskLines: 生 HTML の input があっても行はずれない', () => {
  const src = '<input type="checkbox"> raw\n\n- [ ] A\n- [ ] B\n';
  assert.deepEqual(findTaskLines(src, ['A', 'B']), [2, 3]);
});

test('findTaskLines: 対応づけられなければ null', () => {
  assert.equal(findTaskLines('- [ ] a\n', ['a', 'zzz']), null);
  assert.equal(findTaskLines('```\n- [ ] a\n```\n', ['a']), null);
});

test('indentLine', () => {
  assert.equal(indentLine('- a', 1), '  - a');
  assert.equal(indentLine('  - a', -1), '- a');
  assert.equal(indentLine('- a', -1), '- a');
  assert.equal(indentLine(' - a', -1), '- a');
  assert.equal(indentLine('\t- a', -1), '- a');
  assert.equal(indentLine('- a', 0), '- a');
});

test('resolveRelativePath', () => {
  assert.deepEqual(resolveRelativePath(['A', 'B'], 'img.png'), ['A', 'B', 'img.png']);
  assert.deepEqual(resolveRelativePath(['A', 'B'], './attachments/x.png'), ['A', 'B', 'attachments', 'x.png']);
  assert.deepEqual(resolveRelativePath(['A', 'B'], '../x.png'), ['A', 'x.png']);
  assert.deepEqual(resolveRelativePath(['A'], '../../x.png'), ['x.png']);
  assert.deepEqual(resolveRelativePath(['A', 'B'], '/top/x.png'), ['top', 'x.png']);
  assert.deepEqual(resolveRelativePath([], 'attachments/Pasted%20image%201.png'), ['attachments', 'Pasted image 1.png']);
  assert.deepEqual(resolveRelativePath([], '%E3%83%86%E3%82%B9%E3%83%88.png'), ['テスト.png']);
  assert.deepEqual(resolveRelativePath([], '%E0%A4%A.png'), ['%E0%A4%A.png']);
  assert.deepEqual(resolveRelativePath(['A'], 'x.png?raw=1#h'), ['A', 'x.png']);
});

test('parseObsidianEmbed', () => {
  assert.deepEqual(parseObsidianEmbed('![[a.png]]'), { name: 'a.png', width: null });
  assert.deepEqual(parseObsidianEmbed('![[a.png|300]]'), { name: 'a.png', width: 300 });
  assert.deepEqual(parseObsidianEmbed('![[a b.png|300x200]]'), { name: 'a b.png', width: 300 });
  assert.deepEqual(parseObsidianEmbed('![[a.png|alt text]]'), { name: 'a.png', width: null });
  assert.equal(parseObsidianEmbed('[[a.png]]'), null);
  assert.equal(parseObsidianEmbed('![a](b)'), null);
});

test('pastedImageName', () => {
  const d = new Date(2026, 0, 2, 3, 4, 5);
  assert.equal(pastedImageName(d, 'png'), 'Pasted image 20260102030405.png');
  assert.equal(pastedImageName(d, 'png', ['Pasted image 20260102030405.png']), 'Pasted image 20260102030405-1.png');
  assert.equal(
    pastedImageName(d, 'png', new Set(['Pasted image 20260102030405.png', 'Pasted image 20260102030405-1.png'])),
    'Pasted image 20260102030405-2.png');
  assert.equal(pastedImageName(d, 'jpg', ['Pasted image 20260102030405.png']), 'Pasted image 20260102030405.jpg');
});

test('conflictFileName', () => {
  const d = new Date(2026, 11, 7, 9, 5);
  assert.equal(conflictFileName('メモ.md', d), 'メモ (競合 2026-12-07 0905).md');
  assert.equal(conflictFileName('a', d), 'a (競合 2026-12-07 0905).md');
});

test('sortEntries / isVisibleEntry', () => {
  const f = (name, mimeType = 'text/markdown') => ({ name, mimeType });
  const sorted = sortEntries([f('b.md'), f('い', FOLDER_MIME), f('a10.md'), f('a2.md'), f('あ', FOLDER_MIME)]);
  assert.deepEqual(sorted.map((e) => e.name), ['あ', 'い', 'a2.md', 'a10.md', 'b.md']);
  assert.equal(isVisibleEntry(f('attachments', FOLDER_MIME)), false);
  assert.equal(isVisibleEntry(f('.obsidian', FOLDER_MIME)), false);
  assert.equal(isVisibleEntry(f('docs', FOLDER_MIME)), true);
  assert.equal(isVisibleEntry(f('a.md')), true);
  assert.equal(isVisibleEntry(f('.hidden.md')), false);
  assert.equal(isVisibleEntry(f('a.png', 'image/png')), false);
});

test('formatDateTime', () => {
  assert.equal(formatDateTime(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04');
  assert.equal(formatDateTime(new Date(2026, 11, 31, 23, 59).getTime()), '2026-12-31 23:59');
});
