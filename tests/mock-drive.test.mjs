import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.location = { search: '?demo=1' };
globalThis.window = {};
const mock = await import('../js/mock-drive.js');
const src = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('mock-drive と drive.js は同じ関数を export する（setAuthErrorHandler を除く）', () => {
  const exp = (text) => [...text.matchAll(/^export (?:async )?(?:function|class) (\w+)/gm)].map((m) => m[1]);
  const realNames = exp(src('../js/drive.js')).filter((n) => n !== 'setAuthErrorHandler').sort();
  const mockNames = exp(src('../js/mock-drive.js')).sort();
  assert.deepEqual(mockNames, realNames);
  for (const n of realNames) assert.ok(n in mock, n);
});

test('版の履歴: 書き込みのたびに残り、readRevisionText で読める', async () => {
  const f = await mock.createText('demo-root', 'rev-test.md', 'v1');
  const r1 = f.headRevisionId;
  const m2 = await mock.updateText(f.id, 'v2');
  window.__mockDrive.editExternally(f.id, (t) => `${t}\nexternal`);
  assert.equal(await mock.readRevisionText(f.id, r1), 'v1');
  assert.equal(await mock.readRevisionText(f.id, m2.headRevisionId), 'v2');
  const head = (await mock.getMetadata(f.id)).headRevisionId;
  assert.equal(await mock.readRevisionText(f.id, head), 'v2\nexternal');
  await assert.rejects(() => mock.readRevisionText(f.id, 'rev-999'), (e) => e.status === 404);
});

test('名前変更では headRevisionId は進まない。editExternally / touch は進む', async () => {
  const f = await mock.createText('demo-root', 'rev-test2.md', 'a');
  await mock.rename(f.id, 'rev-test2b.md');
  assert.equal((await mock.getMetadata(f.id)).headRevisionId, f.headRevisionId);
  const m = window.__mockDrive.editExternally(f.id, () => 'b');
  assert.notEqual(m.headRevisionId, f.headRevisionId);
  assert.equal(await mock.readText(f.id), 'b');
  const t = window.__mockDrive.touch(f.id);
  assert.notEqual(t.headRevisionId, m.headRevisionId);
  assert.throws(() => window.__mockDrive.editExternally(f.id, () => 1));
});

test('touchCalendar: カレンダー区間だけを書き換える', async () => {
  const text0 = await mock.readText('demo-merge-demo');
  window.__mockDrive.touchCalendar('demo-merge-demo', ['- 10:00 テスト']);
  const text1 = await mock.readText('demo-merge-demo');
  assert.ok(text1.includes('<!-- calendar-auto:start -->\n- 10:00 テスト\n<!-- calendar-auto:end -->'));
  assert.equal(text1.replace(/<!-- calendar-auto:start -->[\s\S]*<!-- calendar-auto:end -->/, ''), text0.replace(/<!-- calendar-auto:start -->[\s\S]*<!-- calendar-auto:end -->/, ''));
});

test('findManyByName: vault の外（マイドライブ直下の「資料」）も探す。見つからない名前は空配列', async () => {
  const r = await mock.findManyByName(['外部資料.pdf', '同名資料.pdf', '存在しない資料.pdf', '外部資料.pdf']);
  assert.equal(r.size, 3);
  assert.equal(r.get('外部資料.pdf').length, 1);
  assert.equal(r.get('同名資料.pdf').length, 2);
  assert.deepEqual(r.get('存在しない資料.pdf'), []);
  // vault 外であること
  const e = r.get('外部資料.pdf')[0];
  assert.equal(e.parents[0], 'demo-outside');
  const parent = await mock.getMetadata('demo-outside');
  assert.equal(parent.name, '資料');
  assert.deepEqual(parent.parents, ['root']);
});

test('findManyByName: フォルダとゴミ箱のファイルは返さない', async () => {
  const f = await mock.createText('demo-root', 'trashed-one.md', 'x');
  await mock.trash(f.id);
  const r = await mock.findManyByName(['trashed-one.md', '資料']);
  assert.deepEqual(r.get('trashed-one.md'), []);
  assert.deepEqual(r.get('資料'), []);
});
