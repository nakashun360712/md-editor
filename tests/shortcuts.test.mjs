// js/shortcuts.js（§18）。小さな偽ドライブで、ショートカットがリンク先として見え、名前変更・削除が元に及ばないことを確かめる。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withShortcuts } from '../js/shortcuts.js';
import { createVaultIndex } from '../js/vault-index.js';
import { createMetaCache } from '../js/tree.js';
import { FOLDER_MIME, SHORTCUT_MIME } from '../js/md-utils.js';

function fakeDrive(rows) {
  const nodes = new Map();
  for (const [id, name, parent, kind, target] of rows) {
    nodes.set(id, {
      id, name, parents: parent ? [parent] : [], trashed: false, headRevisionId: `r-${id}`,
      mimeType: kind === 'dir' ? FOLDER_MIME : kind === 'link' ? SHORTCUT_MIME : 'text/markdown',
      ...(kind === 'link' ? { shortcutDetails: { targetId: target } } : {}),
    });
  }
  const copy = (n) => ({ ...n, parents: [...n.parents] });
  const need = (id) => {
    if (!nodes.has(id)) throw Object.assign(new Error('not found'), { status: 404 });
    return nodes.get(id);
  };
  const live = () => [...nodes.values()].filter((n) => !n.trashed);
  return {
    nodes,
    listed: [],
    async listChildren(id) {
      this.listed?.push(id);
      return live().filter((n) => n.parents.includes(id)).map(copy);
    },
    getMetadata: async (id) => copy(need(id)),
    findChild: async (p, name, { folder = false } = {}) => {
      const n = live().find((x) => x.parents.includes(p) && x.name === name && (x.mimeType === FOLDER_MIME) === folder);
      return n ? copy(n) : null;
    },
    findByName: async (name) => live().filter((n) => n.name === name).map(copy),
    findManyByName: async (names) => new Map(names.map((k) => [k, live().filter((n) => n.name === k).map(copy)])),
    search: async () => live().filter((n) => n.mimeType !== FOLDER_MIME).map(copy),
    rename: async (id, name) => {
      need(id).name = name;
      return copy(need(id));
    },
    trash: async (id) => {
      need(id).trashed = true;
      return { id };
    },
  };
}

const BASE = [
  ['my', 'マイドライブ', null, 'dir'],
  ['root', 'vault', 'my', 'dir'],
  ['sub', '研究', 'root', 'dir'],
  ['in', '中.md', 'sub'],
  ['ext', '資料', 'my', 'dir'],
  ['out', '外.md', 'ext'],
  ['deep', '深い', 'ext', 'dir'],
  ['plan', '計画.md', 'deep'],
];
function setup(extra) {
  const raw = fakeDrive([...BASE, ...extra]);
  let meta = null;
  const drive = withShortcuts(raw, { onPlaceChange: (id) => meta.invalidate(id) });
  meta = createMetaCache(drive);
  drive.setShortcutRoot('root');
  return { raw, drive, meta };
}
const paths = async (drive) => {
  const v = createVaultIndex({ drive });
  await v.start('root');
  return v.get().entries.map((e) => `${e.id}:${e.path}`).sort();
};

test('md のショートカット：id はリンク先、名前と親はショートカット。リンク先の親をたどるとルートに着く', async () => {
  const { drive, meta } = setup([['s', '別名.md', 'sub', 'link', 'out']]);
  await meta.get('out'); // 置き場所がわかる前の古いキャッシュ
  const e = (await drive.listChildren('sub')).find((x) => x.shortcutId === 's');
  assert.deepEqual([e.id, e.name, e.parents, e.headRevisionId, e.duplicate], ['out', '別名.md', ['sub'], 'r-out', undefined]);
  const m = await meta.get('out');
  assert.deepEqual([m.name, m.parents], ['別名.md', ['sub']]);
  assert.deepEqual((await meta.chain(m.parents[0], 'root')).map((c) => c.name), ['研究']);
});

test('フォルダのショートカット：中のノートまで索引に入り、検索でもルート配下になる', async () => {
  const { drive, meta } = setup([['s', '外部', 'root', 'link', 'ext']]);
  assert.deepEqual(await paths(drive), ['deep:外部/深い', 'ext:外部', 'in:研究/中.md', 'out:外部/外.md', 'plan:外部/深い/計画.md', 'sub:研究']);
  const hit = (await drive.search('x')).find((f) => f.id === 'plan');
  assert.deepEqual((await meta.chain(hit.parents[0], 'root')).map((c) => c.name), ['外部', '深い']);
  assert.ok((await drive.search('x')).every((f) => f.mimeType !== SHORTCUT_MIME));
});

test('名前変更と削除はショートカットだけに行い、元のファイルは変わらない', async () => {
  const { raw, drive } = setup([['s', '外.md', 'root', 'link', 'out']]);
  await drive.listChildren('root');
  const { shortcutId } = drive.placeOf('out');
  await drive.rename(shortcutId, '新.md');
  assert.equal((await drive.getMetadata('out')).name, '新.md');
  assert.equal(raw.nodes.get('out').name, '外.md');
  await drive.trash(shortcutId);
  assert.equal(raw.nodes.get('out').trashed, false);
  assert.equal(drive.placeOf('out'), null);
  assert.deepEqual((await drive.getMetadata('out')).parents, ['ext']);
});

test('リンク先がルートの中にあれば実際の場所を優先し、索引に2度入れない', async () => {
  const { drive } = setup([['s', '近道.md', 'root', 'link', 'in']]);
  const e = (await drive.listChildren('root')).find((x) => x.shortcutId === 's');
  assert.equal(e.duplicate, true);
  assert.equal(drive.placeOf('in'), null);
  assert.deepEqual(await paths(drive), ['in:研究/中.md', 'sub:研究']);
});

test('同じリンク先に2つのショートカット：場所は1つに決まり、消すともう一方に移る', async () => {
  const { drive } = setup([['s1', 'A.md', 'root', 'link', 'out'], ['s2', 'B.md', 'root', 'link', 'out']]);
  const list = (await drive.listChildren('root')).filter((x) => x.shortcutId);
  assert.equal(list.filter((x) => x.duplicate).length, 1);
  await drive.trash(drive.placeOf('out').shortcutId);
  await drive.listChildren('root');
  assert.ok(drive.placeOf('out'));
});

test('ルート・親フォルダ・自分自身を指すショートカットでも索引が終わる', async () => {
  const { raw, drive, meta } = setup([
    ['a', 'ルートへ', 'sub', 'link', 'root'],
    ['b', '深いへ', 'root', 'link', 'deep'],
    ['c', '親へ', 'deep', 'link', 'ext'],
    ['d', '自分へ', 'deep', 'link', 'deep'],
  ]);
  const got = await paths(drive);
  for (const id of ['deep', 'ext', 'plan', 'out', 'in']) assert.equal(got.filter((p) => p.startsWith(`${id}:`)).length, 1, id);
  assert.equal(new Set(raw.listed).size, raw.listed.length);
  assert.ok(await meta.chain('ext', 'root'));
  assert.deepEqual(await paths(drive), got); // 作り直しても同じ
});

test('リンク切れは broken。索引に入らず、あとで切れたときも置き場所が消える', async () => {
  const { raw, drive } = setup([['s', '無い.md', 'root', 'link', 'none'], ['t', '外.md', 'root', 'link', 'out']]);
  const e = (await drive.listChildren('root')).find((x) => x.id === 's');
  assert.equal(e.broken, true);
  raw.nodes.get('out').trashed = true;
  assert.equal((await drive.listChildren('root')).find((x) => x.id === 't').broken, true);
  assert.equal(drive.placeOf('out'), null);
  assert.deepEqual(await paths(drive), ['in:研究/中.md', 'sub:研究']);
});

test('通信エラーはリンク切れ扱いにせず、読み込みの失敗として伝える', async () => {
  const { raw, drive } = setup([['s', '外.md', 'root', 'link', 'out']]);
  raw.getMetadata = async () => {
    throw Object.assign(new Error('offline'), { status: 0 });
  };
  const d = withShortcuts(raw);
  d.setShortcutRoot('root');
  await assert.rejects(d.listChildren('root'), /offline/);
  assert.equal(drive.placeOf('out'), null);
});

test('findChild：ショートカットのノートとフォルダを、リンク先として返す', async () => {
  const { drive } = setup([['s', '外.md', 'root', 'link', 'out'], ['t', '外部', 'root', 'link', 'ext']]);
  assert.equal((await drive.findChild('root', '外.md')).id, 'out');
  assert.equal((await drive.findChild('root', '外部', { folder: true })).id, 'ext');
  assert.equal(await drive.findChild('root', '外部'), null);
});

test('.md の無いショートカット名には .md を補う', async () => {
  const { drive } = setup([['s', '外 のショートカット', 'root', 'link', 'out']]);
  assert.ok((await drive.listChildren('root')).some((x) => x.name === '外 のショートカット.md'));
});
