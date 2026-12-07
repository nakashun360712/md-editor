import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutsideLookup } from '../js/outside.js';
import { outsideCandidateName, sortOutsideEntries, outsideMarkText } from '../js/links.js';

const entry = (id, name, modifiedTime, parent = 'F') => ({ id, name, modifiedTime, parents: [parent], mimeType: 'application/pdf' });

/** 架空の Drive。files: エントリ配列。calls に findManyByName の引数を記録する */
function fakeDrive(files, { fail = false } = {}) {
  const calls = [];
  const meta = [];
  return {
    calls,
    meta,
    async findManyByName(names) {
      calls.push([...names]);
      if (fail) throw new Error('boom');
      const out = new Map(names.map((n) => [n.normalize('NFC'), []]));
      for (const f of files) out.get(f.name.normalize('NFC'))?.push(f);
      return out;
    },
    async getMetadata(id) {
      meta.push(id);
      if (id === 'bad') throw new Error('404');
      return { id, name: `フォルダ-${id}` };
    },
  };
}

test('outsideCandidateName: .md 以外で拡張子のあるものだけ', () => {
  assert.equal(outsideCandidateName('資料.pdf'), '資料.pdf');
  assert.equal(outsideCandidateName('フォルダ/資料.pdf'), '資料.pdf');
  assert.equal(outsideCandidateName('図.png|300'), '図.png');
  assert.equal(outsideCandidateName('資料.pdf#page=3'), '資料.pdf');
  assert.equal(outsideCandidateName('ノート'), null);
  assert.equal(outsideCandidateName('ノート.md'), null);
  assert.equal(outsideCandidateName('Ver 1.2'), null);
  assert.equal(outsideCandidateName(''), null);
  assert.equal(outsideCandidateName('#見出し'), null);
});

test('sortOutsideEntries: 更新日時の新しい順、outsideMarkText', () => {
  const l = sortOutsideEntries([entry('a', 'x.pdf', '2025-01-01T00:00:00Z'), entry('b', 'x.pdf', '2026-01-01T00:00:00Z'), entry('c', 'x.pdf', undefined)]);
  assert.deepEqual(l.map((e) => e.id), ['b', 'a', 'c']);
  assert.equal(outsideMarkText(1), '（vault 外）');
  assert.equal(outsideMarkText(3), '（vault 外・同名 3 件）');
});

test('lookup: 未解決の名前を1回の問い合わせでまとめて探す', async () => {
  const d = fakeDrive([entry('1', 'a.pdf', '2026-01-01T00:00:00Z')]);
  const o = createOutsideLookup({ drive: d });
  const r = await o.lookup(['a.pdf', 'b.pdf', 'a.pdf']);
  assert.equal(d.calls.length, 1);
  assert.deepEqual(d.calls[0], ['a.pdf', 'b.pdf']);
  assert.equal(r.get('a.pdf').length, 1);
  assert.deepEqual(r.get('b.pdf'), []);
});

test('lookup: 短い時間内に別々に呼ばれても（リンクと画像）1回の問い合わせにまとまる', async () => {
  const d = fakeDrive([entry('1', 'a.pdf', '2026-01-01T00:00:00Z'), entry('2', 'b.png', '2026-01-01T00:00:00Z')]);
  const o = createOutsideLookup({ drive: d });
  const [x, y] = await Promise.all([o.lookup(['a.pdf']), o.lookup(['b.png', 'a.pdf'])]);
  assert.equal(d.calls.length, 1);
  assert.deepEqual(d.calls[0].sort(), ['a.pdf', 'b.png']);
  assert.equal(x.get('a.pdf').length, 1);
  assert.equal(y.get('b.png').length, 1);
});

test('lookup: 結果（見つからなかった名前も）をキャッシュし、clear で捨てる', async () => {
  const d = fakeDrive([entry('1', 'a.pdf', '2026-01-01T00:00:00Z')]);
  const o = createOutsideLookup({ drive: d });
  await o.lookup(['a.pdf', 'b.pdf']);
  await o.lookup(['a.pdf', 'b.pdf']);
  assert.equal(d.calls.length, 1);
  await o.lookup(['a.pdf', 'c.pdf']); // c だけ新規
  assert.equal(d.calls.length, 2);
  assert.deepEqual(d.calls[1], ['c.pdf']);
  o.clear();
  await o.lookup(['a.pdf', 'b.pdf']);
  assert.equal(d.calls.length, 3);
});

test('lookup: 同時に呼んでも同じ名前は1回しか問い合わせない', async () => {
  const d = fakeDrive([entry('1', 'a.pdf', '2026-01-01T00:00:00Z')]);
  const o = createOutsideLookup({ drive: d });
  const [x, y] = await Promise.all([o.lookup(['a.pdf']), o.lookup(['a.pdf'])]);
  assert.equal(d.calls.length, 1);
  assert.equal(x.get('a.pdf').length, 1);
  assert.equal(y.get('a.pdf').length, 1);
});

test('lookup: 同名が複数なら新しい順', async () => {
  const d = fakeDrive([entry('old', 'a.pdf', '2025-01-01T00:00:00Z'), entry('new', 'a.pdf', '2026-05-01T00:00:00Z')]);
  const o = createOutsideLookup({ drive: d });
  const r = await o.lookup(['a.pdf']);
  assert.deepEqual(r.get('a.pdf').map((e) => e.id), ['new', 'old']);
});

test('lookup: NFD の名前で保存されていても NFC のキーで引ける', async () => {
  const nfd = 'ガイド.pdf'.normalize('NFD');
  const d = fakeDrive([entry('1', nfd, '2026-01-01T00:00:00Z')]);
  const o = createOutsideLookup({ drive: d });
  const r = await o.lookup([nfd]);
  assert.equal(r.get('ガイド.pdf'.normalize('NFC')).length, 1);
});

test('lookup: 失敗した名前は結果に含めず、キャッシュもしない（次回は再問い合わせ）', async () => {
  const d = fakeDrive([], { fail: true });
  const o = createOutsideLookup({ drive: d });
  const r = await o.lookup(['a.pdf']);
  assert.equal(r.has('a.pdf'), false);
  await o.lookup(['a.pdf']);
  assert.equal(d.calls.length, 2);
});

test('lookup: clear 後に古い問い合わせが終わっても、新しいキャッシュを汚さない', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const d = {
    calls: 0,
    async findManyByName(names) {
      d.calls++;
      if (d.calls === 1) await gate;
      return new Map(names.map((n) => [n, d.calls === 1 ? [entry('stale', n, '2020-01-01T00:00:00Z')] : []]));
    },
    async getMetadata() { return { name: 'x' }; },
  };
  const o = createOutsideLookup({ drive: d });
  const p = o.lookup(['a.pdf']);
  o.clear();
  release();
  await p;
  const r = await o.lookup(['a.pdf']);
  assert.equal(d.calls, 2);
  assert.deepEqual(r.get('a.pdf'), []);
});

test('folderName: キャッシュし、失敗は空文字', async () => {
  const d = fakeDrive([]);
  const o = createOutsideLookup({ drive: d });
  assert.equal(await o.folderName('f1'), 'フォルダ-f1');
  assert.equal(await o.folderName('f1'), 'フォルダ-f1');
  assert.deepEqual(d.meta, ['f1']);
  assert.equal(await o.folderName('bad'), '');
  assert.equal(await o.folderName(null), '');
});
