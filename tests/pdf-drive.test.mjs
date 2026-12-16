import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertHtmlToPdf, cleanupTempDocs, needsDrivePdf, isTouchDevice, sharePdf } from '../js/pdf-drive.js';

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get: (k, f = null) => (m.has(k) ? m.get(k) : f),
    set: (k, v) => (m.set(k, v), true),
    remove: (k) => void m.delete(k),
    has: (k) => m.has(k),
  };
}

function fakeDrive(over = {}) {
  const log = [];
  return {
    log,
    createTempDoc: async (name, html) => (log.push(['create', name, html]), { id: 'T1' }),
    exportDocPdf: async (id) => (log.push(['export', id]), new Blob(['%PDF'], { type: 'application/pdf' })),
    deleteTempDoc: async (id) => void log.push(['delete', id]),
    listTempDocs: async () => (log.push(['list']), []),
    ...over,
  };
}

test('convertHtmlToPdf: 成功したら PDF を返し、一時ファイルを消してフラグも消す', async () => {
  const drive = fakeDrive();
  const storage = fakeStorage();
  const r = await convertHtmlToPdf({ drive, storage, title: 'メモ', html: '<p>a</p>' });
  assert.equal(r.cleaned, true);
  assert.equal(r.blob.type, 'application/pdf');
  assert.deepEqual(drive.log.map((l) => l[0]), ['create', 'export', 'delete']);
  assert.equal(drive.log[0][1], 'md-editor の一時ファイル（自動で削除されます）メモ');
  assert.equal(drive.log[0][2], '<p>a</p>');
  assert.equal(storage.has('pdfTempPending'), false);
});

test('convertHtmlToPdf: export が失敗しても削除し、元のエラーを投げる', async () => {
  const err = new Error('export 失敗');
  const drive = fakeDrive({ exportDocPdf: async () => { throw err; } });
  const storage = fakeStorage();
  await assert.rejects(() => convertHtmlToPdf({ drive, storage, title: 't', html: 'h' }), (e) => e === err);
  assert.deepEqual(drive.log.map((l) => l[0]), ['create', 'delete']);
  assert.equal(storage.has('pdfTempPending'), false);
});

test('convertHtmlToPdf: 削除が失敗したら1回再試行し、駄目なら cleaned:false でフラグを残して PDF は返す', async () => {
  let n = 0;
  const drive = fakeDrive({ deleteTempDoc: async () => { n++; throw new Error('消せない'); } });
  const storage = fakeStorage();
  const r = await convertHtmlToPdf({ drive, storage, title: 't', html: 'h' });
  assert.equal(n, 2);
  assert.equal(r.cleaned, false);
  assert.ok(r.blob);
  assert.equal(storage.get('pdfTempPending'), true);
});

test('convertHtmlToPdf: 削除の1回目だけ失敗なら再試行で成功', async () => {
  let n = 0;
  const drive = fakeDrive({ deleteTempDoc: async () => { if (n++ === 0) throw new Error('一時的'); } });
  const storage = fakeStorage();
  const r = await convertHtmlToPdf({ drive, storage, title: 't', html: 'h' });
  assert.equal(r.cleaned, true);
  assert.equal(storage.has('pdfTempPending'), false);
});

test('convertHtmlToPdf: export 失敗かつ削除も失敗なら、投げるのは export のエラーでフラグは残る', async () => {
  const err = new Error('export 失敗');
  const drive = fakeDrive({ exportDocPdf: async () => { throw err; }, deleteTempDoc: async () => { throw new Error('x'); } });
  const storage = fakeStorage();
  await assert.rejects(() => convertHtmlToPdf({ drive, storage, title: 't', html: 'h' }), (e) => e === err);
  assert.equal(storage.get('pdfTempPending'), true);
});

test('convertHtmlToPdf: createTempDoc が失敗してもフラグは残る', async () => {
  const drive = fakeDrive({ createTempDoc: async () => { throw new Error('応答なし'); } });
  const storage = fakeStorage();
  await assert.rejects(() => convertHtmlToPdf({ drive, storage, title: 't', html: 'h' }));
  assert.equal(storage.get('pdfTempPending'), true);
});

test('cleanupTempDocs: フラグがなければ問い合わせない', async () => {
  const drive = fakeDrive();
  await cleanupTempDocs({ drive, storage: fakeStorage() });
  assert.deepEqual(drive.log, []);
});

test('cleanupTempDocs: 10分以上たったものだけ消し、残りがなければフラグを消す', async () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const drive = fakeDrive({
    listTempDocs: async () => [
      { id: 'old', createdTime: '2026-12-16T11:00:00Z' },
      { id: 'edge', createdTime: '2026-12-16T11:50:00Z' },
    ],
  });
  const storage = fakeStorage({ pdfTempPending: true });
  await cleanupTempDocs({ drive, storage, now });
  assert.deepEqual(drive.log.filter((l) => l[0] === 'delete').map((l) => l[1]), ['old', 'edge']);
  assert.equal(storage.has('pdfTempPending'), false);
});

test('cleanupTempDocs: 10分未満のものは消さず、フラグも残す', async () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const drive = fakeDrive({ listTempDocs: async () => [{ id: 'new', createdTime: '2026-12-16T11:55:00Z' }] });
  const storage = fakeStorage({ pdfTempPending: true });
  await cleanupTempDocs({ drive, storage, now });
  assert.equal(drive.log.filter((l) => l[0] === 'delete').length, 0);
  assert.equal(storage.get('pdfTempPending'), true);
});

test('cleanupTempDocs: 削除や一覧の失敗は投げず、フラグを残す', async () => {
  const now = Date.parse('2026-12-16T12:00:00Z');
  const storage = fakeStorage({ pdfTempPending: true });
  await cleanupTempDocs({
    drive: fakeDrive({
      listTempDocs: async () => [{ id: 'a', createdTime: '2026-12-16T10:00:00Z' }],
      deleteTempDoc: async () => { throw new Error('x'); },
    }),
    storage,
    now,
  });
  assert.equal(storage.get('pdfTempPending'), true);
  await cleanupTempDocs({ drive: fakeDrive({ listTempDocs: async () => { throw new Error('y'); } }), storage, now });
  assert.equal(storage.get('pdfTempPending'), true);
});

test('needsDrivePdf / isTouchDevice', () => {
  assert.equal(needsDrivePdf({ standalone: true, maxTouchPoints: 5 }), true);
  assert.equal(needsDrivePdf({ standalone: false, maxTouchPoints: 5 }), false);
  assert.equal(needsDrivePdf({ maxTouchPoints: 5 }), false);
  assert.equal(needsDrivePdf({ standalone: true, maxTouchPoints: 0 }), false);
  assert.equal(isTouchDevice({ maxTouchPoints: 5 }), true);
  assert.equal(isTouchDevice({ maxTouchPoints: 1 }), false);
  assert.equal(isTouchDevice({}), false);
});

test('sharePdf: share を同期的に呼び、結果を返す', async () => {
  const file = { name: 'a.pdf' };
  let shared = null;
  const nav = { canShare: (d) => d.files[0] === file, share: (d) => ((shared = d), Promise.resolve()) };
  const p = sharePdf(file, nav);
  assert.deepEqual(shared, { files: [file] }); // await を待たずに呼ばれている
  assert.equal(await p, 'shared');
});

test('sharePdf: AbortError は cancelled、使えなければ unsupported、ほかの例外は投げる', async () => {
  const file = {};
  const abort = Object.assign(new Error('x'), { name: 'AbortError' });
  assert.equal(await sharePdf(file, { canShare: () => true, share: async () => { throw abort; } }), 'cancelled');
  assert.equal(await sharePdf(file, {}), 'unsupported');
  assert.equal(await sharePdf(file, { canShare: () => false, share: async () => {} }), 'unsupported');
  const boom = new Error('boom');
  await assert.rejects(() => sharePdf(file, { canShare: () => true, share: async () => { throw boom; } }), (e) => e === boom);
});

test('convertHtmlToPdf: 前回の消し残しのフラグがあれば、今回成功してもフラグを残す', async () => {
  const storage = fakeStorage({ pdfTempPending: true });
  const r = await convertHtmlToPdf({ drive: fakeDrive(), storage, title: 't', html: 'h' });
  assert.equal(r.cleaned, true);
  assert.equal(storage.has('pdfTempPending'), true);
});
