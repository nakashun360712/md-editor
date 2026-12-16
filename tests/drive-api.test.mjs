// js/drive.js の新しい関数（findManyByName / readRevisionText）が、期待どおりの Drive API 呼び出しを組み立てるか。fetch は偽物。
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { search: '', origin: 'http://localhost', pathname: '/' };
const store = new Map([['auth:token', JSON.stringify({ token: 'T', expiresAt: Date.now() + 3600e3 })]]);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const drive = await import('../js/drive.js');

function withFetch(handler, fn) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init, calls.length);
  };
  return fn(calls).finally(() => {
    globalThis.fetch = orig;
  });
}
const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });

test('readRevisionText: revisions/{revId}?alt=media を呼ぶ', async () => {
  await withFetch(
    () => ({ ok: true, status: 200, text: async () => '古い本文' }),
    async (calls) => {
      assert.equal(await drive.readRevisionText('file 1', 'rev/2'), '古い本文');
      assert.match(calls[0].url, /\/files\/file%201\/revisions\/rev%2F2\?alt=media$/);
      assert.equal(calls[0].init.headers.Authorization, 'Bearer T');
    },
  );
});

test('readRevisionText: 404 は DriveError', async () => {
  await withFetch(
    () => ({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({ error: { message: 'Revision not found' } }) }),
    async () => {
      await assert.rejects(() => drive.readRevisionText('f', 'r'), (e) => e.status === 404);
    },
  );
});

test('findManyByName: 名前を OR でまとめて1回、フォルダとゴミ箱は除く', async () => {
  await withFetch(
    () => json({ files: [{ id: '1', name: '資料.pdf', mimeType: 'application/pdf' }] }),
    async (calls) => {
      const r = await drive.findManyByName(["資料.pdf", "it's.pdf", '資料.pdf']);
      assert.equal(calls.length, 1);
      const q = new URL(calls[0].url).searchParams.get('q');
      assert.match(q, /^\(name = '資料\.pdf' or name = 'it\\'s\.pdf'/);
      assert.match(q, /\) and trashed = false and mimeType != 'application\/vnd\.google-apps\.folder'$/);
      assert.equal(r.get('資料.pdf').length, 1);
      assert.deepEqual(r.get("it's.pdf"), []);
    },
  );
});

test('findManyByName: 31 件以上は30件ずつに分割する', async () => {
  const names = Array.from({ length: 65 }, (_, i) => `f${i}.pdf`);
  await withFetch(
    () => json({ files: [] }),
    async (calls) => {
      const r = await drive.findManyByName(names);
      assert.equal(calls.length, 3);
      assert.equal(r.size, 65);
      const counts = calls.map((c) => (new URL(c.url).searchParams.get('q').match(/name = /g) || []).length);
      assert.deepEqual(counts, [30, 30, 5]);
    },
  );
});

test('findManyByName: NFD の綴りも問い合わせ、結果は NFC のキーで返す', async () => {
  const nfc = 'ガイド.pdf'.normalize('NFC');
  const nfd = nfc.normalize('NFD');
  await withFetch(
    () => json({ files: [{ id: '1', name: nfd }] }),
    async (calls) => {
      const r = await drive.findManyByName([nfc]);
      const q = new URL(calls[0].url).searchParams.get('q');
      assert.ok(q.includes(`name = '${nfc}'`) && q.includes(`name = '${nfd}'`));
      assert.equal(r.get(nfc).length, 1);
    },
  );
});

test('findManyByName: ページングをたどる', async () => {
  await withFetch(
    (url, init, n) => (n === 1 ? json({ files: [{ id: '1', name: 'a.pdf' }], nextPageToken: 'P2' }) : json({ files: [{ id: '2', name: 'a.pdf' }] })),
    async (calls) => {
      const r = await drive.findManyByName(['a.pdf']);
      assert.equal(calls.length, 2);
      assert.match(calls[1].url, /pageToken=P2/);
      assert.equal(r.get('a.pdf').length, 2);
    },
  );
});

// ---- iOS の PDF 作成用の一時ファイル（§17.5） ----
const textOf = async (blob) => new TextDecoder().decode(await blob.arrayBuffer());

test('createTempDoc: multipart で Google ドキュメントを作る（parents なし・appProperties の目印・HTML 本文）', async () => {
  await withFetch(
    () => json({ id: 'doc1' }),
    async (calls) => {
      const r = await drive.createTempDoc('一時', '<p>あ</p>');
      assert.deepEqual(r, { id: 'doc1' });
      assert.equal(calls[0].init.method, 'POST');
      const u = new URL(calls[0].url);
      assert.equal(u.searchParams.get('uploadType'), 'multipart');
      assert.equal(u.searchParams.get('fields'), 'id');
      const body = await textOf(calls[0].init.body);
      const meta = JSON.parse(body.split('\r\n\r\n')[1].split('\r\n--')[0]);
      assert.deepEqual(meta, {
        name: '一時',
        mimeType: 'application/vnd.google-apps.document',
        appProperties: { mdEditorTemp: '1' },
      });
      assert.match(body, /Content-Type: text\/html; charset=UTF-8\r\n\r\n<p>あ<\/p>\r\n--/);
    },
  );
});

test('createText: 既存の multipart の動作は変わらない（parents あり・本文の型はファイルの型）', async () => {
  await withFetch(
    () => json({ id: 'n1' }),
    async (calls) => {
      await drive.createText('P', 'a.md', '本文');
      const body = await textOf(calls[0].init.body);
      const meta = JSON.parse(body.split('\r\n\r\n')[1].split('\r\n--')[0]);
      assert.deepEqual(meta, { name: 'a.md', parents: ['P'], mimeType: 'text/markdown' });
      assert.match(body, /Content-Type: text\/markdown\r\n\r\n本文/);
      assert.match(calls[0].url, /fields=id,name,mimeType/);
    },
  );
});

test('exportDocPdf: files/{id}/export?mimeType=application/pdf を呼び Blob を返す', async () => {
  await withFetch(
    () => ({ ok: true, status: 200, blob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) }),
    async (calls) => {
      const b = await drive.exportDocPdf('d 1');
      assert.match(calls[0].url, /\/files\/d%201\/export\?mimeType=application\/pdf$/);
      assert.equal(b.type, 'application/pdf');
    },
  );
});

test('deleteTempDoc: 目印を確かめてから DELETE する', async () => {
  await withFetch(
    (url, init) => (init && init.method === 'DELETE' ? { ok: true, status: 204 } : json({ id: 'd1', appProperties: { mdEditorTemp: '1' } })),
    async (calls) => {
      await drive.deleteTempDoc('d1');
      assert.equal(calls.length, 2);
      assert.match(calls[0].url, /\/files\/d1\?fields=id,appProperties$/);
      assert.equal(calls[1].init.method, 'DELETE');
      assert.match(calls[1].url, /\/files\/d1$/);
    },
  );
});

test('deleteTempDoc: 目印がないファイルは DELETE を呼ばずエラー', async () => {
  for (const props of [undefined, {}, { mdEditorTemp: '0' }]) {
    await withFetch(
      () => json({ id: 'x', appProperties: props }),
      async (calls) => {
        await assert.rejects(() => drive.deleteTempDoc('x'), (e) => e.name === 'DriveError');
        assert.equal(calls.length, 1);
        assert.ok(calls.every((c) => !(c.init && c.init.method === 'DELETE')));
      },
    );
  }
});

test('deleteTempDoc: 確認でも削除でも 404 は成功扱い、ほかのエラーは投げる', async () => {
  const notFound = { ok: false, status: 404, statusText: 'Not Found', json: async () => ({ error: { message: 'File not found' } }) };
  await withFetch(() => notFound, async () => {
    await drive.deleteTempDoc('gone');
  });
  await withFetch(
    (url, init) => (init && init.method === 'DELETE' ? notFound : json({ id: 'd', appProperties: { mdEditorTemp: '1' } })),
    async () => {
      await drive.deleteTempDoc('gone2');
    },
  );
  await withFetch(
    () => ({ ok: false, status: 500, statusText: 'x', json: async () => ({}) }),
    async () => {
      await assert.rejects(() => drive.deleteTempDoc('d'), (e) => e.status === 500);
    },
  );
});

test('listTempDocs: appProperties の目印で探す', async () => {
  await withFetch(
    () => json({ files: [{ id: 'a', createdTime: '2026-01-01T00:00:00Z' }] }),
    async (calls) => {
      const r = await drive.listTempDocs();
      assert.deepEqual(r, [{ id: 'a', createdTime: '2026-01-01T00:00:00Z' }]);
      const u = new URL(calls[0].url);
      assert.equal(u.searchParams.get('q'), "appProperties has { key='mdEditorTemp' and value='1' } and trashed = false");
      assert.equal(u.searchParams.get('fields'), 'files(id,createdTime)');
      assert.equal(u.searchParams.get('pageSize'), '100');
    },
  );
});
