import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPins } from '../js/pins.js';

/** findChild / readText / updateText / createText / createFolder だけの架空の Drive */
function fakeDrive({ withDir = true, text = null } = {}) {
  const files = new Map(); // id -> {name, parent, text, mimeType, folder}
  let seq = 0;
  const calls = [];
  if (withDir) files.set('dir', { name: '.obsidian', parent: 'root', folder: true });
  if (text !== null) files.set('bm', { name: 'bookmarks.json', parent: 'dir', text, mimeType: 'application/json' });
  return {
    files,
    calls,
    fail: false,
    async findChild(parent, name, { folder = false } = {}) {
      calls.push(`find:${name}`);
      for (const [id, f] of files) if (f.parent === parent && f.name === name && !!f.folder === folder) return { id, name };
      return null;
    },
    async readText(id) {
      calls.push('read');
      return files.get(id).text;
    },
    async updateText(id, t, { mimeType } = {}) {
      if (this.fail) throw new Error('500');
      calls.push(`update:${mimeType}`);
      files.get(id).text = t;
      return { id };
    },
    async createText(parent, name, t, mimeType) {
      calls.push(`create:${name}:${mimeType}`);
      const id = `f${++seq}`;
      files.set(id, { name, parent, text: t, mimeType });
      return { id, name };
    },
    async createFolder(parent, name) {
      calls.push(`mkdir:${name}`);
      const id = `d${++seq}`;
      files.set(id, { name, parent, folder: true });
      return { id, name };
    },
    textOf(name) {
      for (const f of files.values()) if (f.name === name) return f.text;
      return undefined;
    },
  };
}

const paths = (pins) => pins.list().map((p) => p.path);

test('読み込み：ファイルが無ければ空。ピン留めすると .obsidian と bookmarks.json を作る', async () => {
  const drive = fakeDrive({ withDir: false });
  const pins = createPins({ drive });
  await pins.start('root');
  assert.equal(pins.getStatus(), 'ready');
  assert.deepEqual(pins.list(), []);
  assert.equal(await pins.pin('メモ.md'), true);
  assert.ok(drive.calls.includes('mkdir:.obsidian'));
  assert.ok(drive.calls.includes('create:bookmarks.json:application/json'));
  const saved = JSON.parse(drive.textOf('bookmarks.json'));
  assert.equal(saved.items[0].path, 'メモ.md');
  assert.equal(saved.items[0].type, 'file');
  assert.ok(pins.isPinned('メモ.md'));
});

test('書き込みの前に読み直し、ほかの端末での変更を消さない', async () => {
  const drive = fakeDrive({ text: JSON.stringify({ items: [{ type: 'file', path: 'a.md' }] }) });
  const pins = createPins({ drive });
  await pins.start('root');
  assert.deepEqual(paths(pins), ['a.md']);
  // ほかの端末で b.md が足された
  drive.files.get('bm').text = JSON.stringify({ items: [{ type: 'file', path: 'a.md' }, { type: 'group', title: 'G', items: [{ type: 'file', path: 'b.md' }] }] });
  await pins.pin('c.md');
  assert.deepEqual(paths(pins), ['a.md', 'b.md', 'c.md']);
  const saved = JSON.parse(drive.textOf('bookmarks.json'));
  assert.equal(saved.items[1].type, 'group');
  assert.ok(drive.calls.includes('update:application/json'));
  await pins.unpin('b.md');
  assert.deepEqual(paths(pins), ['a.md', 'c.md']);
});

test('画面には先に反映し、続けて押しても順番に書く', async () => {
  const drive = fakeDrive({ text: '' });
  const pins = createPins({ drive });
  await pins.start('root');
  const p1 = pins.pin('a.md');
  const p2 = pins.pin('b.md');
  const p3 = pins.unpin('a.md');
  assert.deepEqual(paths(pins), ['b.md']); // 書き込みを待たずに反映
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(JSON.parse(drive.textOf('bookmarks.json')).items.map((i) => i.path), ['b.md']);
  assert.deepEqual(paths(pins), ['b.md']);
});

test('壊れた bookmarks.json は書き換えない', async () => {
  const errors = [];
  const drive = fakeDrive({ text: '{ broken' });
  const pins = createPins({ drive, onError: (e) => errors.push(e.message) });
  await pins.start('root');
  assert.equal(pins.getStatus(), 'invalid');
  assert.equal(await pins.pin('a.md'), false);
  assert.equal(drive.textOf('bookmarks.json'), '{ broken');
  assert.equal(errors.length, 1);
});

test('書き込みに失敗したら Drive の状態に戻す', async () => {
  const errors = [];
  const drive = fakeDrive({ text: JSON.stringify({ items: [{ type: 'file', path: 'a.md' }] }) });
  const pins = createPins({ drive, onError: (e) => errors.push(e.message) });
  await pins.start('root');
  drive.fail = true;
  assert.equal(await pins.pin('b.md'), false);
  assert.deepEqual(paths(pins), ['a.md']);
  assert.equal(errors.length, 1);
});

test('名前の変更・削除：ピン留めに関係なければ Drive に触らない', async () => {
  const drive = fakeDrive({ text: JSON.stringify({ items: [{ type: 'file', path: 'dir/a.md' }, { type: 'file', path: 'b.md' }] }) });
  const pins = createPins({ drive });
  await pins.start('root');
  drive.calls.length = 0;
  await pins.renamed('other.md', 'x.md');
  await pins.removed('other');
  assert.deepEqual(drive.calls, []);
  await pins.renamed('dir', 'フォルダ');
  assert.deepEqual(paths(pins), ['フォルダ/a.md', 'b.md']);
  await pins.removed('b.md');
  assert.deepEqual(JSON.parse(drive.textOf('bookmarks.json')).items.map((i) => i.path), ['フォルダ/a.md']);
});

test('refreshIfStale: 1 分以上経っていれば読み直す', async () => {
  const drive = fakeDrive({ text: JSON.stringify({ items: [] }) });
  const pins = createPins({ drive });
  await pins.start('root');
  drive.files.get('bm').text = JSON.stringify({ items: [{ type: 'file', path: 'new.md' }] });
  pins.refreshIfStale(Date.now() + 1000);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(paths(pins), []);
  pins.refreshIfStale(Date.now() + 61 * 1000);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(paths(pins), ['new.md']);
});
