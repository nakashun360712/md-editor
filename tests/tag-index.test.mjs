import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTagIndex } from '../js/tag-index.js';
import { makeIndex } from '../js/links.js';

/** 架空の vault（createVaultIndex の get / onChange だけ） */
function fakeVault(files) {
  const listeners = new Set();
  let index = null;
  return {
    get: () => index,
    onChange(fn) {
      listeners.add(fn);
    },
    /** files: [[id, name, rev]] */
    set(list) {
      index = makeIndex(list.map(([id, name, rev]) => ({ id, name, mimeType: 'text/markdown', parentId: 'root', path: name, rev })));
      listeners.forEach((fn) => fn());
    },
    files,
  };
}

function fakeDrive(texts, { fail = new Set(), delayMs = 2 } = {}) {
  const reads = [];
  let active = 0;
  let maxActive = 0;
  return {
    reads,
    get maxActive() { return maxActive; },
    async readText(id) {
      reads.push(id);
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, delayMs));
      active--;
      if (fail.has(id)) throw new Error('500');
      return texts[id];
    },
  };
}

function memStore() {
  const m = new Map();
  return {
    m,
    get: (k, fb = null) => (m.has(k) ? JSON.parse(m.get(k)) : fb),
    set: (k, v) => {
      m.set(k, JSON.stringify(v));
      return true;
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 30));


test('初回は全ノートを読み、2 回目は rev が変わったノートと新しいノートだけ読む', async () => {
  const texts = { a: '#研究 本文', b: '---\ntags: [日記]\n---\n', c: 'タグなし' };
  const drive = fakeDrive(texts);
  const vault = fakeVault();
  const store = memStore();
  const ti = createTagIndex({ drive, vault, store });
  ti.start('root');
  vault.set([['a', 'a.md', 'r1'], ['b', 'b.md', 'r1'], ['c', 'c.md', 'r1'], ['p', 'x.pdf', 'r1']]);
  await ti.sync();
  assert.deepEqual(drive.reads.sort(), ['a', 'b', 'c']); // .md 以外は読まない
  assert.deepEqual(ti.getStatus(), { status: 'ready', done: 3, total: 3 });
  assert.deepEqual([...ti.noteIds('研究')], ['a']);
  assert.deepEqual([...ti.noteIds('日記')], ['b']);

  // 再起動（キャッシュから）：b の rev が変わり、d が増え、c が消えた
  const drive2 = fakeDrive({ ...texts, b: '#新しい', d: '#研究/実験' });
  const vault2 = fakeVault();
  const ti2 = createTagIndex({ drive: drive2, vault: vault2, store });
  ti2.start('root');
  assert.deepEqual([...ti2.noteIds('研究')], ['a']); // 索引ができる前からキャッシュで使える
  vault2.set([['a', 'a.md', 'r1'], ['b', 'b.md', 'r2'], ['d', 'd.md', 'r1']]);
  await ti2.sync();
  assert.deepEqual(drive2.reads.sort(), ['b', 'd']);
  assert.deepEqual([...ti2.noteIds('研究')].sort(), ['a', 'd']);
  assert.equal(ti2.noteIds('日記').size, 0);
  assert.equal(ti2.noteIds('新しい').size, 1);
  const saved = store.get('tagCache');
  assert.equal(saved.rootId, 'root');
  assert.deepEqual(Object.keys(saved.notes).sort(), ['a', 'b', 'd']);
});

test('ルートフォルダが違うキャッシュは使わない', async () => {
  const store = memStore();
  store.set('tagCache', { v: 1, rootId: 'other', notes: { a: ['r1', '古い'] } });
  const drive = fakeDrive({ a: '#新' });
  const vault = fakeVault();
  const ti = createTagIndex({ drive, vault, store });
  ti.start('root');
  assert.equal(ti.summary().size, 0);
  vault.set([['a', 'a.md', 'r1']]);
  await ti.sync();
  assert.deepEqual(drive.reads, ['a']);
  assert.equal(ti.noteIds('新').size, 1);
});

test('読めなかったノートはキャッシュに入れず、次の同期で読み直す。同時実行は最大 4', async () => {
  const texts = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`n${i}`, `#t${i}`]));
  const drive = fakeDrive(texts, { fail: new Set(['n3']) });
  const vault = fakeVault();
  const ti = createTagIndex({ drive, vault, store: memStore() });
  ti.start('root');
  vault.set(Object.keys(texts).map((id) => [id, `${id}.md`, 'r1']));
  await ti.sync();
  assert.ok(drive.maxActive <= 4);
  assert.equal(ti.noteIds('t3').size, 0);
  assert.equal(ti.noteIds('t4').size, 1);
  drive.reads.length = 0;
  vault.set(Object.keys(texts).map((id) => [id, `${id}.md`, 'r1'])); // 索引が変わった → 裏で同期
  await tick();
  await ti.sync();
  assert.deepEqual([...new Set(drive.reads)], ['n3']); // 読み直すのは失敗した n3 だけ
});

test('setLive: 編集中のタグを反映し、変わったときだけ通知する', async () => {
  const drive = fakeDrive({ a: '#旧' });
  const vault = fakeVault();
  const ti = createTagIndex({ drive, vault, store: memStore() });
  ti.start('root');
  vault.set([['a', 'a.md', 'r1']]);
  await ti.sync();
  let calls = 0;
  ti.onChange(() => calls++);
  ti.setLive('a', '#旧');
  assert.equal(calls, 0);
  ti.setLive('a', '#新 #Sub/子');
  assert.equal(calls, 1);
  assert.equal(ti.noteIds('旧').size, 0);
  assert.equal(ti.noteIds('sub').size, 1);
  assert.equal(ti.displayName('SUB/子'), 'Sub/子');
});
