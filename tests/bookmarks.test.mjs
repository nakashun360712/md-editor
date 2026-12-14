import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBookmarks, serializeBookmarks, pinnedNotes, isPinned, addPin, removePin, renamePath, removePath, pinLabel, headingOf,
} from '../js/bookmarks.js';

const sample = () => ({
  items: [
    { type: 'file', ctime: 1, path: 'a.md' },
    { type: 'folder', ctime: 2, path: 'dir' },
    { type: 'group', ctime: 3, title: 'G', items: [
      { type: 'file', ctime: 4, path: 'dir/b.md' },
      { type: 'search', ctime: 5, query: 'x' },
      { type: 'file', ctime: 6, path: 'a.md' }, // 重複
    ] },
    { type: 'file', ctime: 7, path: 'a.md', subpath: '#見出し' },
    { type: 'file', ctime: 8, path: 'pic.png' }, // ノートではない
    { type: 'url', ctime: 9, url: 'https://example.com' },
  ],
  extra: 'keep',
});

test('parseBookmarks: 空は空の一覧、壊れたものは null', () => {
  assert.deepEqual(parseBookmarks(''), { items: [] });
  assert.deepEqual(parseBookmarks('{}'), { items: [] });
  assert.equal(parseBookmarks('{'), null);
  assert.equal(parseBookmarks('[]'), null);
  assert.equal(parseBookmarks('{"items": 1}'), null);
  const d = sample();
  assert.deepEqual(parseBookmarks(serializeBookmarks(d)), d);
  assert.match(serializeBookmarks({ items: [] }), /^\{\n {2}"items"/);
});

test('pinnedNotes: グループの中もたどり、ノートだけ・重複なし・順番どおり', () => {
  assert.deepEqual(pinnedNotes(sample()), [
    { path: 'a.md', subpath: '', title: '' },
    { path: 'dir/b.md', subpath: '', title: '' },
    { path: 'a.md', subpath: '#見出し', title: '' },
  ]);
  assert.deepEqual(pinnedNotes(null), []);
});

test('isPinned: 見出しのブックマークはノートのピン留めに数えない。大文字小文字と NFC を無視', () => {
  const d = { items: [{ type: 'file', path: 'x.md', subpath: '#h' }, { type: 'file', path: 'Dir/が.md' }] };
  assert.equal(isPinned(d, 'x.md'), false);
  assert.equal(isPinned(d, 'dir/が.md'), true);
  assert.equal(isPinned(d, 'dir/が.md'), true); // NFD
});

test('addPin: 末尾に追加、ほかの項目は残す。すでにあれば同じオブジェクト', () => {
  const d = sample();
  const n = addPin(d, 'new.md', 100);
  assert.deepEqual(n.items.at(-1), { type: 'file', ctime: 100, path: 'new.md' });
  assert.equal(n.items.length, d.items.length + 1);
  assert.equal(n.extra, 'keep');
  assert.equal(d.items.length, 6); // 元は変えない
  assert.equal(addPin(d, 'A.md'), d);
});

test('removePin: グループの中も含めて消し、見出し付きは残す', () => {
  const n = removePin(sample(), 'a.md');
  assert.deepEqual(pinnedNotes(n).map((p) => p.path + p.subpath), ['dir/b.md', 'a.md#見出し']);
  assert.equal(n.items.find((x) => x.type === 'group').items.length, 2); // 空でもグループ自体は残る
  assert.ok(n.items.some((x) => x.type === 'url'));
  const h = removePin(sample(), 'a.md', '#見出し');
  assert.deepEqual(pinnedNotes(h).map((p) => p.path + p.subpath), ['a.md', 'dir/b.md']);
  const d = sample();
  assert.equal(removePin(d, 'none.md'), d);
});

test('renamePath: ノートとフォルダ（中のノートも、folder 項目も）', () => {
  const d = sample();
  const n = renamePath(d, 'a.md', 'z.md');
  assert.deepEqual(pinnedNotes(n).map((p) => p.path), ['z.md', 'dir/b.md', 'z.md']);
  const f = renamePath(d, 'dir', 'フォルダ');
  assert.deepEqual(pinnedNotes(f).map((p) => p.path), ['a.md', 'フォルダ/b.md', 'a.md']);
  assert.equal(f.items[1].path, 'dir'); // folder 項目はこのアプリでは変えない（file だけ）
  assert.equal(renamePath(d, 'di', 'x'), d); // 前方一致でもフォルダの境界でなければ変えない
  assert.equal(renamePath(d, 'a.md', 'a.md'), d);
});

test('removePath: ノート、フォルダの中のノート', () => {
  assert.deepEqual(pinnedNotes(removePath(sample(), 'dir')).map((p) => p.path), ['a.md', 'a.md']);
  assert.deepEqual(pinnedNotes(removePath(sample(), 'a.md')).map((p) => p.path), ['dir/b.md']);
});

test('pinLabel / headingOf', () => {
  assert.equal(pinLabel({ path: 'dir/メモ.md', subpath: '', title: '' }), 'メモ');
  assert.equal(pinLabel({ path: 'dir/メモ.md', subpath: '#手順', title: '' }), 'メモ › 手順');
  assert.equal(pinLabel({ path: 'dir/メモ.md', subpath: '', title: '大事' }), '大事');
  assert.equal(headingOf('#^abc'), '');
  assert.equal(headingOf('#見出し'), '見出し');
  assert.equal(headingOf(''), '');
});
