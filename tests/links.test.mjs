import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normKey, fileKind, parseLink, linkLabel, extractLinks, makeIndex, resolveLink,
  detectLinkTrigger, insertTextFor, rankCompletions, findHeadingLine, headingMatches, headingTargetKey,
  parseAppConfig, attachmentPlan, relativeSegments, buildImageLink, driveFileId, driveFolderId, linkFileTarget,
} from '../js/links.js';

const FOLDER = 'application/vnd.google-apps.folder';
let n = 0;
/** 架空の vault を作る。paths の末尾が `/` ならフォルダ */
function vault(paths) {
  const entries = paths.map((p) => {
    const isFolder = p.endsWith('/');
    const clean = isFolder ? p.slice(0, -1) : p;
    const name = clean.split('/').pop();
    return { id: `id${++n}`, name, mimeType: isFolder ? FOLDER : /\.md$/i.test(name) ? 'text/markdown' : 'application/octet-stream', parentId: 'p', path: clean };
  });
  return makeIndex(entries);
}
const pathOf = (e) => (e ? e.path : null);

test('parseLink: 基本・別名・見出し・ブロック参照・幅', () => {
  assert.deepEqual(parseLink('ノート'), { target: 'ノート', heading: '', alias: '', width: null });
  assert.deepEqual(parseLink('a/b|表示名'), { target: 'a/b', heading: '', alias: '表示名', width: null });
  assert.deepEqual(parseLink(' a # 見出し | 別名 '), { target: 'a', heading: '見出し', alias: '別名', width: null });
  assert.equal(parseLink('a#^abc123').heading, '^abc123');
  assert.equal(parseLink('img.png|300').width, 300);
  assert.equal(parseLink('img.png|300x200').width, 300);
  assert.equal(parseLink('img.png|alt').width, null);
  assert.equal(parseLink('a\\|b').target, 'a'); // 表中の \|
  assert.equal(parseLink('#見出し').target, '');
});

test('linkLabel: 別名 / 見出し付き', () => {
  assert.equal(linkLabel(parseLink('a|表示名')), '表示名');
  assert.equal(linkLabel(parseLink('a#見出し')), 'a > 見出し');
  assert.equal(linkLabel(parseLink('a#H1#H2')), 'a > H1 > H2');
  assert.equal(linkLabel(parseLink('フォルダ/a')), 'フォルダ/a');
});

test('extractLinks: コードブロックとインラインコードの中は除く', () => {
  const text = [
    '[[a]] と ![[b.png|200]]',
    '`[[code]]` と [[c#h|x]]',
    '```',
    '[[fenced]]',
    '```',
    '~~~js',
    '[[tilde]]',
    '~~~',
    '[[d]]',
  ].join('\n');
  const l = extractLinks(text);
  assert.deepEqual(l.map((x) => [x.embed, x.target]), [[false, 'a'], [true, 'b.png'], [false, 'c'], [false, 'd']]);
  assert.equal(l[1].width, 200);
  assert.equal(l[2].heading, 'h');
  assert.equal(text.slice(l[0].index, l[0].index + l[0].raw.length), '[[a]]');
  assert.equal(text.slice(l[3].index, l[3].index + 3), '[[d');
});

test('fileKind: 画像 / pdf / ノート / その他', () => {
  assert.equal(fileKind('a.PNG'), 'image');
  assert.equal(fileKind('a.jpeg'), 'image');
  assert.equal(fileKind('a.pdf'), 'pdf');
  assert.equal(fileKind('a.md'), 'note');
  assert.equal(fileKind('a.xlsx'), 'other');
  assert.equal(fileKind('noext'), 'other');
});

test('resolveLink: 名前だけ（.md を補う）・拡張子付き', () => {
  const idx = vault(['研究/', '研究/メモ.md', 'attachments/', 'attachments/図.png', 'attachments/資料.pdf', 'attachments/data.xlsx']);
  assert.equal(pathOf(resolveLink(idx, 'メモ')), '研究/メモ.md');
  assert.equal(pathOf(resolveLink(idx, 'メモ.md')), '研究/メモ.md');
  assert.equal(pathOf(resolveLink(idx, '図.png')), 'attachments/図.png');
  assert.equal(pathOf(resolveLink(idx, '資料.pdf')), 'attachments/資料.pdf');
  assert.equal(pathOf(resolveLink(idx, 'data.xlsx')), 'attachments/data.xlsx');
  assert.equal(resolveLink(idx, '資料'), null); // 拡張子なしは .md 扱い
  assert.equal(resolveLink(idx, '存在しない'), null);
});

test('resolveLink: フォルダは対象外', () => {
  const idx = vault(['研究/', 'x.md']);
  assert.equal(resolveLink(idx, '研究'), null);
  assert.equal(resolveLink(idx, '研究/'), null);
});

test('resolveLink: # と | は取り除く', () => {
  const idx = vault(['a.md']);
  assert.equal(pathOf(resolveLink(idx, 'a#見出し')), 'a.md');
  assert.equal(pathOf(resolveLink(idx, 'a|表示名')), 'a.md');
  assert.equal(pathOf(resolveLink(idx, ' a #^blk | x ')), 'a.md');
});

test('resolveLink: 空の target はリンク元ノート自身', () => {
  const idx = vault(['f/', 'f/a.md']);
  assert.equal(pathOf(resolveLink(idx, '#見出し', 'f/a.md')), 'f/a.md');
  assert.equal(resolveLink(idx, '#見出し', ''), null);
});

test('resolveLink: パス指定（ルート基準 → ノート基準）', () => {
  const idx = vault(['研究/', '研究/メモ.md', '研究/sub/', '研究/sub/深い.md', '日記/', '日記/メモ.md', 'メモ.md']);
  // ルート基準
  assert.equal(pathOf(resolveLink(idx, '研究/メモ', '日記/メモ.md')), '研究/メモ.md');
  assert.equal(pathOf(resolveLink(idx, '/研究/メモ.md', '日記/メモ.md')), '研究/メモ.md');
  assert.equal(pathOf(resolveLink(idx, '日記/メモ|別名', '研究/メモ.md')), '日記/メモ.md');
  // ノート基準（ルート基準では見つからない）
  assert.equal(pathOf(resolveLink(idx, 'sub/深い', '研究/メモ.md')), '研究/sub/深い.md');
  assert.equal(pathOf(resolveLink(idx, './sub/深い', '研究/メモ.md')), '研究/sub/深い.md');
  assert.equal(pathOf(resolveLink(idx, '../日記/メモ', '研究/メモ.md')), '日記/メモ.md');
  // ルート基準が優先
  assert.equal(pathOf(resolveLink(idx, '研究/メモ', '研究/sub/深い.md')), '研究/メモ.md');
  assert.equal(resolveLink(idx, '存在しない/メモ', '研究/メモ.md'), null);
});

test('resolveLink: パスの末尾が一致すれば見つける（Obsidian と同様）', () => {
  const idx = vault(['a/', 'a/b/', 'a/b/c.md']);
  assert.equal(pathOf(resolveLink(idx, 'b/c')), 'a/b/c.md');
  assert.equal(resolveLink(idx, 'x/c'), null);
});

test('resolveLink: 同名が複数 → 同じフォルダ → パスが最短', () => {
  const idx = vault(['A/', 'A/メモ.md', 'B/', 'B/深/', 'B/深/メモ.md', 'C/', 'C/深/', 'C/深/さらに/', 'C/深/さらに/メモ.md']);
  assert.equal(pathOf(resolveLink(idx, 'メモ', 'B/深/他.md')), 'B/深/メモ.md'); // 同じフォルダ
  assert.equal(pathOf(resolveLink(idx, 'メモ', 'C/深/さらに/他.md')), 'C/深/さらに/メモ.md');
  assert.equal(pathOf(resolveLink(idx, 'メモ', 'A/他.md')), 'A/メモ.md');
  assert.equal(pathOf(resolveLink(idx, 'メモ', 'Z/他.md')), 'A/メモ.md'); // どれとも違う → 最短
  assert.equal(pathOf(resolveLink(idx, 'メモ')), 'A/メモ.md');
});

test('resolveLink: 大文字小文字を区別しない', () => {
  const idx = vault(['Notes/', 'Notes/Hello World.md', 'img/', 'img/Photo.PNG']);
  assert.equal(pathOf(resolveLink(idx, 'hello world')), 'Notes/Hello World.md');
  assert.equal(pathOf(resolveLink(idx, 'HELLO WORLD.MD')), 'Notes/Hello World.md');
  assert.equal(pathOf(resolveLink(idx, 'notes/hello world')), 'Notes/Hello World.md');
  assert.equal(pathOf(resolveLink(idx, 'photo.png')), 'img/Photo.PNG');
});

test('resolveLink: NFC / NFD どちらで書かれていても一致する', () => {
  const nfd = 'ガイド資料'.normalize('NFD');
  const nfc = 'ガイド資料'.normalize('NFC');
  assert.notEqual(nfd, nfc);
  const idx = vault([`${nfd}/`, `${nfd}/${nfd}.md`, `${nfd}/${nfd}.pdf`]);
  assert.equal(resolveLink(idx, nfc).name, `${nfd}.md`);
  assert.equal(resolveLink(idx, `${nfc}.pdf`).name, `${nfd}.pdf`);
  assert.equal(resolveLink(idx, `${nfc}/${nfc}`).name, `${nfd}.md`);
  const idx2 = vault([`${nfc}.md`]);
  assert.equal(resolveLink(idx2, nfd).name, `${nfc}.md`);
  assert.equal(normKey(nfd), normKey(nfc));
});

test('resolveLink: 名前に点を含むノート（拡張子ではない）', () => {
  const idx = vault(['Ver 1.2.md', 'v1.md']);
  assert.equal(pathOf(resolveLink(idx, 'Ver 1.2')), 'Ver 1.2.md');
  assert.equal(pathOf(resolveLink(idx, 'v1')), 'v1.md');
});

test('埋め込みの種類：画像 / pdf / ノート / その他は解決結果の名前から判別できる', () => {
  const idx = vault(['att/', 'att/図.png', 'att/資料.pdf', 'ノート.md', 'att/表.xlsx']);
  const kinds = ['図.png', '資料.pdf', 'ノート', '表.xlsx'].map((t) => fileKind(resolveLink(idx, t).name));
  assert.deepEqual(kinds, ['image', 'pdf', 'note', 'other']);
});

test('detectLinkTrigger', () => {
  assert.deepEqual(detectLinkTrigger('前 [[ab', 6), { start: 4, query: 'ab' });
  assert.deepEqual(detectLinkTrigger('![[', 3), { start: 3, query: '' });
  assert.equal(detectLinkTrigger('[[ab]] 後', 8), null); // ]] の後
  assert.equal(detectLinkTrigger('[[a\nb', 5), null); // 改行
  assert.equal(detectLinkTrigger('[[a|b', 5), null);
  assert.equal(detectLinkTrigger('[[a#b', 5), null);
  assert.equal(detectLinkTrigger('なし', 2), null);
  assert.equal(detectLinkTrigger('[[abc]]', 3).query, 'a'); // カーソルが [[ の内側
});

test('rankCompletions: ノート優先 → 前方一致 → 部分一致 → パス一致', () => {
  const idx = vault([
    '研究/', '研究/実験ログ.md', '研究/ログ整理.md', '研究/ノート.md',
    'ログ/', 'ログ/無関係.md',
    'attachments/', 'attachments/ログ.png', 'attachments/図.png',
  ]);
  const r = rankCompletions(idx, 'ログ');
  assert.deepEqual(r.map((x) => x.label), ['ログ整理', '実験ログ', '無関係', 'ログ.png']);
  assert.equal(r[0].dir, '研究');
  assert.equal(r[2].dir, 'ログ');
  assert.equal(r[3].dir, 'attachments');
});

test('rankCompletions: 大文字小文字・NFD を無視、空クエリは全件、最大 20 件', () => {
  const idx = vault(['Alpha.md', `${'ガ'.normalize('NFD')}ンマ.md`]);
  assert.deepEqual(rankCompletions(idx, 'ALP').map((x) => x.label), ['Alpha']);
  assert.equal(rankCompletions(idx, 'ガ').length, 1);
  assert.equal(rankCompletions(idx, '').length, 2);
  const many = vault(Array.from({ length: 30 }, (_, i) => `n${String(i).padStart(2, '0')}.md`));
  assert.equal(rankCompletions(many, '').length, 20);
  assert.equal(rankCompletions(many, 'n', 5).length, 5);
  assert.deepEqual(rankCompletions(idx, '存在しない'), []);
});

test('insertTextFor: 同名があるときだけフォルダ付き。.md は付けない。添付は拡張子付き', () => {
  const idx = vault(['A/', 'A/メモ.md', 'B/', 'B/メモ.md', 'ユニーク.md', 'att/', 'att/図.png', 'att2/', 'att2/図.png', 'att/資料.pdf']);
  const by = (p) => idx.files.find((e) => e.path === p);
  assert.equal(insertTextFor(idx, by('A/メモ.md')), 'A/メモ');
  assert.equal(insertTextFor(idx, by('B/メモ.md')), 'B/メモ');
  assert.equal(insertTextFor(idx, by('ユニーク.md')), 'ユニーク');
  assert.equal(insertTextFor(idx, by('att/資料.pdf')), '資料.pdf');
  assert.equal(insertTextFor(idx, by('att/図.png')), 'att/図.png');
  // 挿入した文字列は同じファイルに解決される
  assert.equal(resolveLink(idx, insertTextFor(idx, by('B/メモ.md'))), by('B/メモ.md'));
  assert.equal(resolveLink(idx, insertTextFor(idx, by('att2/図.png'))), by('att2/図.png'));
});

test('見出し: 行の検索（フェンス内は除く）と一致判定', () => {
  const text = ['# タイトル', '本文', '```', '## 偽物', '```', '## **太字** 見出し ##', '### 末尾'].join('\n');
  assert.equal(findHeadingLine(text, 'タイトル'), 0);
  assert.equal(findHeadingLine(text, '偽物'), -1);
  assert.equal(findHeadingLine(text, '太字 見出し'), 5);
  assert.equal(findHeadingLine(text, '上位#末尾'), 6); // ネストは最後の見出し
  assert.equal(findHeadingLine(text, '^blockid'), -1); // ブロック参照は対象外
  assert.equal(findHeadingLine(text, '無い'), -1);
  assert.equal(headingTargetKey(''), null);
  assert.equal(headingMatches('Hello  World', 'hello world'), true);
  assert.equal(headingMatches('A', 'B'), false);
});

test('parseAppConfig', () => {
  assert.deepEqual(parseAppConfig('{"attachmentFolderPath":"/attachments","useMarkdownLinks":true,"x":1}'), { attachmentFolderPath: '/attachments', useMarkdownLinks: true });
  assert.deepEqual(parseAppConfig('{}'), {});
  assert.deepEqual(parseAppConfig('壊れている'), {});
  assert.deepEqual(parseAppConfig('{"useMarkdownLinks":"yes"}'), {});
});

test('attachmentPlan: attachmentFolderPath の各形式', () => {
  const note = ['研究', 'sub'];
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '/attachments' }, note), { folderSegs: ['attachments'], markdown: false });
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '/a/b' }, note).folderSegs, ['a', 'b']);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: './x' }, note).folderSegs, ['研究', 'sub', 'x']);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '../x' }, note).folderSegs, ['研究', 'x']);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '.' }, note).folderSegs, ['研究', 'sub']);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: './' }, note).folderSegs, ['研究', 'sub']);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '/' }, note).folderSegs, []);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: 'plain' }, note).folderSegs, ['plain']);
  assert.deepEqual(attachmentPlan({}, note).folderSegs, []); // 未設定 → ルート直下
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '   ' }, note).folderSegs, []);
  assert.deepEqual(attachmentPlan({ attachmentFolderPath: '/x' }, []).folderSegs, ['x']);
});

test('attachmentPlan: useMarkdownLinks と app.json が無い場合', () => {
  assert.equal(attachmentPlan({ useMarkdownLinks: true }, []).markdown, true);
  assert.equal(attachmentPlan({ useMarkdownLinks: false }, []).markdown, false);
  assert.equal(attachmentPlan({}, []).markdown, false);
  // app.json が無い → 従来どおりノートのフォルダの attachments、標準リンク
  assert.deepEqual(attachmentPlan(null, ['研究']), { folderSegs: ['研究', 'attachments'], markdown: true });
  assert.deepEqual(attachmentPlan(null, []), { folderSegs: ['attachments'], markdown: true });
});

test('relativeSegments / buildImageLink', () => {
  assert.deepEqual(relativeSegments(['a', 'b'], ['a', 'b', 'attachments', 'x.png']), ['attachments', 'x.png']);
  assert.deepEqual(relativeSegments(['a', 'b'], ['attachments', 'x.png']), ['..', '..', 'attachments', 'x.png']);
  assert.deepEqual(relativeSegments(['a', 'b'], ['a', 'c', 'x.png']), ['..', 'c', 'x.png']);
  assert.deepEqual(relativeSegments([], ['x.png']), ['x.png']);

  const wiki = attachmentPlan({ attachmentFolderPath: '/attachments' }, ['研究']);
  assert.equal(buildImageLink(wiki, 'Pasted image 1.png', ['研究']), '![[Pasted image 1.png]]');
  const md = attachmentPlan({ attachmentFolderPath: '/attachments', useMarkdownLinks: true }, ['研究']);
  assert.equal(buildImageLink(md, 'Pasted image 1.png', ['研究']), '![](../attachments/Pasted%20image%201.png)');
  assert.equal(buildImageLink(md, 'a.png', []), '![](attachments/a.png)');
  const legacy = attachmentPlan(null, ['研究']);
  assert.equal(buildImageLink(legacy, 'Pasted image 1.png', ['研究']), '![](attachments/Pasted%20image%201.png)');
  const same = attachmentPlan({ attachmentFolderPath: '.', useMarkdownLinks: true }, ['研究']);
  assert.equal(buildImageLink(same, 'a b.png', ['研究']), '![](a%20b.png)');
});

test('driveFileId: ドライブのファイルの URL だけから ID を取り出す（§19）', () => {
  const id = '1wH3JfYLXibRd_lr-SS';
  for (const u of [
    `https://drive.google.com/file/d/${id}/view`,
    `https://drive.google.com/file/d/${id}/view?usp=sharing`,
    `https://drive.google.com/file/d/${id}`,
    `https://drive.google.com/file/u/0/d/${id}/edit`,
    `https://drive.google.com/a/example.com/file/d/${id}/view`,
    `https://drive.google.com/open?id=${id}`,
    `https://drive.google.com/uc?export=download&id=${id}`,
  ]) assert.equal(driveFileId(u), id, u);
  for (const u of [
    `https://drive.google.com/drive/folders/${id}`,
    `https://docs.google.com/document/d/${id}/edit`,
    `https://example.com/file/d/${id}/view`,
    `http://drive.google.com/file/d/${id}/view`,
    'https://drive.google.com/open?id=a/b',
    'メモ.md',
    '',
  ]) assert.equal(driveFileId(u), null, u);
});

test('driveFolderId / linkFileTarget: 本文の最初のドライブの URL（§22）', () => {
  assert.equal(driveFolderId('https://drive.google.com/drive/folders/1s8V3w5?usp=sharing'), '1s8V3w5');
  assert.equal(driveFolderId('https://drive.google.com/drive/u/0/folders/ab-C_1'), 'ab-C_1');
  assert.equal(driveFolderId('https://example.com/drive/folders/x'), null);
  assert.equal(linkFileTarget('[旅行](https://drive.google.com/drive/folders/F1)\n'), 'F1');
  assert.equal(linkFileTarget('説明 https://example.com/a\n<https://drive.google.com/file/d/N1/view> https://drive.google.com/file/d/N2/view'), 'N1');
  assert.equal(linkFileTarget('まだ何もない'), null);
  assert.equal(linkFileTarget(''), null);
});
