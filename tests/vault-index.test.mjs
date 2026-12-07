import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVaultIndex, readVaultAppConfig, isSkippedFolder } from '../js/vault-index.js';
import { resolveLink } from '../js/links.js';

const FOLDER = 'application/vnd.google-apps.folder';

/** 架空の Drive。tree: {folderId: [[id, name, mime]...]} */
function fakeDrive(tree, { delayMs = 5, files = {} } = {}) {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  return {
    calls,
    get maxActive() { return maxActive; },
    async listChildren(id) {
      calls.push(id);
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, delayMs));
      active--;
      if (!tree[id]) throw new Error('404');
      return tree[id].map(([cid, name, mimeType]) => ({ id: cid, name, mimeType: mimeType || 'text/markdown', parents: [id] }));
    },
    async findChild(parentId, name, { folder = false } = {}) {
      const c = (tree[parentId] || []).find(([, n, m]) => n === name && (m === FOLDER) === folder);
      return c ? { id: c[0], name: c[1], mimeType: c[2] || 'text/markdown' } : null;
    },
    async readText(id) {
      return files[id];
    },
  };
}

const sampleTree = () => ({
  root: [['f1', '研究', FOLDER], ['f2', '.obsidian', FOLDER], ['f3', '.trash', FOLDER], ['f4', '.git', FOLDER], ['n0', 'ルート.md'], ['att', 'attachments', FOLDER]],
  f1: [['n1', 'メモ.md'], ['f5', 'sub', FOLDER]],
  f5: [['n2', '深い.md']],
  f2: [['x', 'app.json', 'application/json']],
  f3: [['y', 'ごみ.md']],
  f4: [['z', 'config']],
  att: [['p1', '資料.pdf', 'application/pdf']],
});

test('build: 全ファイルを列挙し、.obsidian / ドットフォルダ / .trash には入らない', async () => {
  const drive = fakeDrive(sampleTree());
  const v = createVaultIndex({ drive });
  assert.equal(v.get(), null);
  v.start('root');
  assert.equal(await v.whenReady(1000), true);
  const idx = v.get();
  const paths = idx.entries.map((e) => e.path).sort();
  assert.deepEqual(paths, ['attachments', 'attachments/資料.pdf', 'ルート.md', '研究', '研究/memo'.replace('memo', 'メモ.md'), '研究/sub', '研究/sub/深い.md'].sort());
  assert.ok(!drive.calls.includes('f2') && !drive.calls.includes('f3') && !drive.calls.includes('f4'));
  assert.equal(resolveLink(idx, '深い').path, '研究/sub/深い.md');
  assert.equal(v.getStatus(), 'ready');
  assert.equal(isSkippedFolder('.obsidian'), true);
  assert.equal(isSkippedFolder('normal'), false);
});

test('build: 同時実行は最大 6', async () => {
  const tree = { root: [] };
  for (let i = 0; i < 40; i++) {
    tree.root.push([`d${i}`, `dir${i}`, FOLDER]);
    tree[`d${i}`] = [[`n${i}`, `n${i}.md`]];
  }
  const drive = fakeDrive(tree, { delayMs: 10 });
  const v = createVaultIndex({ drive, concurrency: 50 });
  v.start('root');
  await v.whenReady(5000);
  assert.ok(drive.maxActive <= 6, `maxActive=${drive.maxActive}`);
  assert.ok(drive.maxActive > 1);
  assert.equal(v.get().files.length, 40);
});

test('whenReady: 完成前は待ち、タイムアウトなら false、ルート失敗なら false', async () => {
  const slow = fakeDrive(sampleTree(), { delayMs: 200 });
  const v = createVaultIndex({ drive: slow });
  v.start('root');
  assert.equal(await v.whenReady(20), false);
  assert.equal(await v.whenReady(3000), true);

  const bad = createVaultIndex({ drive: fakeDrive({}) });
  bad.start('root');
  assert.equal(await bad.whenReady(1000), false);
  assert.equal(bad.getStatus(), 'error');
});

test('add / rename / remove が索引に反映される（フォルダの名前変更は子孫のパスも更新）', async () => {
  const v = createVaultIndex({ drive: fakeDrive(sampleTree()) });
  v.start('root');
  await v.whenReady(1000);
  let changes = 0;
  v.onChange(() => changes++);

  v.add({ id: 'new1', name: '新規.md', mimeType: 'text/markdown', parents: ['f1'] });
  assert.equal(resolveLink(v.get(), '新規').path, '研究/新規.md');
  v.add({ id: 'up1', name: 'Pasted image 1.png', mimeType: 'image/png', parents: ['att'] });
  assert.equal(resolveLink(v.get(), 'Pasted image 1.png').path, 'attachments/Pasted image 1.png');
  v.add({ id: 'hid', name: 'x.md', mimeType: 'text/markdown', parents: ['f3'] }); // 対象外の場所
  assert.equal(resolveLink(v.get(), 'x'), null);
  v.add({ id: 'dot', name: '.hidden', mimeType: FOLDER, parents: ['root'] });
  assert.equal(v.findFolderId(['.hidden']), null);

  v.rename('f1', '研究室');
  assert.equal(resolveLink(v.get(), 'メモ').path, '研究室/メモ.md');
  assert.equal(resolveLink(v.get(), '深い').path, '研究室/sub/深い.md');
  v.rename('n0', 'ルート改.md');
  assert.equal(resolveLink(v.get(), 'ルート'), null);
  assert.equal(resolveLink(v.get(), 'ルート改').path, 'ルート改.md');

  assert.equal(v.findFolderId(['研究室', 'sub']), 'f5');
  assert.equal(v.findFolderId(['研究室', 'SUB']), 'f5');
  assert.equal(v.findFolderId([]), 'root');

  v.remove('f1');
  assert.equal(resolveLink(v.get(), 'メモ'), null);
  assert.equal(resolveLink(v.get(), '深い'), null);
  assert.equal(resolveLink(v.get(), '新規'), null);
  assert.ok(changes >= 5);
});

test('rebuild: 作り直し中も古い索引が使え、完了で置き換わる。refreshIfStale は 10 分経過時のみ', async () => {
  const tree = sampleTree();
  const drive = fakeDrive(tree, { delayMs: 30 });
  const v = createVaultIndex({ drive });
  v.start('root');
  await v.whenReady(2000);
  tree.f1.push(['n9', '追加.md']);
  const p = v.rebuild();
  assert.equal(resolveLink(v.get(), '追加'), null); // まだ古い
  assert.ok(v.get());
  await p;
  assert.equal(resolveLink(v.get(), '追加').path, '研究/追加.md');

  const before = drive.calls.length;
  v.refreshIfStale(Date.now() + 60 * 1000);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(drive.calls.length, before);
  v.refreshIfStale(Date.now() + 11 * 60 * 1000);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(drive.calls.length > before);
});

test('readVaultAppConfig: 在る / 無い / 壊れている', async () => {
  const mk = (text) => fakeDrive({ root: [['o', '.obsidian', FOLDER]], o: [['a', 'app.json', 'application/json']] }, { files: { a: text } });
  assert.deepEqual(await readVaultAppConfig(mk('{"attachmentFolderPath":"/attachments"}'), 'root'), { attachmentFolderPath: '/attachments' });
  assert.deepEqual(await readVaultAppConfig(mk('壊れ'), 'root'), {});
  assert.equal(await readVaultAppConfig(fakeDrive({ root: [] }), 'root'), null);
  assert.equal(await readVaultAppConfig(fakeDrive({ root: [['o', '.obsidian', FOLDER]], o: [] }), 'root'), null);
});
