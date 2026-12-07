import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  continueList, toggleTaskAtLine, toTaskLine, toggleBulletLine, toggleHeadingLine,
  toggleNthTask, countTasks, indentLine, resolveRelativePath, parseObsidianEmbed,
  pastedImageName, conflictFileName, sortEntries, isVisibleEntry, isListLine, FOLDER_MIME,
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

test('toggleNthTask: 基本', () => {
  const src = '- [ ] a\n- [x] b\ntext\n- [ ] c';
  assert.equal(toggleNthTask(src, 0), '- [x] a\n- [x] b\ntext\n- [ ] c');
  assert.equal(toggleNthTask(src, 1), '- [ ] a\n- [ ] b\ntext\n- [ ] c');
  assert.equal(toggleNthTask(src, 2), '- [ ] a\n- [x] b\ntext\n- [x] c');
  assert.equal(toggleNthTask(src, 3), src);
  assert.equal(toggleNthTask(src, -1), src);
});

test('toggleNthTask: コードブロック内は数えない', () => {
  const src = ['- [ ] a', '```', '- [ ] code', '```', '- [ ] b', '~~~md', '- [ ] code2', '~~~', '- [ ] c'].join('\n');
  assert.equal(countTasks(src), 3);
  assert.equal(toggleNthTask(src, 1).split('\n')[4], '- [x] b');
  assert.equal(toggleNthTask(src, 1).split('\n')[2], '- [ ] code');
  assert.equal(toggleNthTask(src, 2).split('\n')[8], '- [x] c');
});

test('toggleNthTask: 長いフェンス内の短いフェンスでは閉じない', () => {
  const src = '````\n```\n- [ ] x\n````\n- [ ] y';
  assert.equal(countTasks(src), 1);
  assert.equal(toggleNthTask(src, 0), '````\n```\n- [ ] x\n````\n- [x] y');
});

test('toggleNthTask: ネストと番号付き', () => {
  const src = '- [ ] a\n  - [ ] b\n1. [x] c';
  assert.equal(toggleNthTask(src, 1), '- [ ] a\n  - [x] b\n1. [x] c');
  assert.equal(toggleNthTask(src, 2), '- [ ] a\n  - [ ] b\n1. [ ] c');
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
