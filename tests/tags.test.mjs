import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTagName, tagLineage, findInlineTags, splitFrontmatter, parseFrontmatterProps, tagsFromProps, maskFrontmatter,
  extractTags, summarizeTags, tagTreeRows, detectTagTrigger, tagWordEnd, rankTagCompletions, parseTagQuery,
} from '../js/tags.js';

const names = (list) => list.map((t) => t.name);

test('cleanTagName: 数字だけ・/ 始まり・記号入りはタグではない。末尾の / は除く', () => {
  assert.equal(cleanTagName('研究'), '研究');
  assert.equal(cleanTagName('a_b-c'), 'a_b-c');
  assert.equal(cleanTagName('親/子/'), '親/子');
  assert.equal(cleanTagName('1st'), '1st');
  assert.equal(cleanTagName('🚀launch'), '🚀launch');
  assert.equal(cleanTagName('123'), null);
  assert.equal(cleanTagName('2024/12'), null);
  assert.equal(cleanTagName('/a'), null);
  assert.equal(cleanTagName('a b'), null);
  assert.equal(cleanTagName('a.b'), null);
  assert.equal(cleanTagName(''), null);
});

test('tagLineage: 入れ子の祖先と自身', () => {
  assert.deepEqual(tagLineage('a/b/c'), ['a', 'a/b', 'a/b/c']);
  assert.deepEqual(tagLineage('a'), ['a']);
});

test('findInlineTags: 行頭か空白の後の # だけ。句読点・記号で終わる', () => {
  assert.deepEqual(findInlineTags('#a 本文 #研究/実験、次 #日記。'), [
    { index: 0, length: 2, name: 'a' },
    { index: 6, length: 6, name: '研究/実験' },
    { index: 15, length: 3, name: '日記' },
  ]);
  assert.deepEqual(names(findInlineTags('a#b [[x#見出し]] http://e.com/#frag (#paren) # 見出し ## h')), []);
  assert.deepEqual(names(findInlineTags('#123 #2024/12 #v2 #a#b')), ['v2', 'a']);
  assert.deepEqual(names(findInlineTags('#タグ（全角括弧）')), ['タグ']);
  assert.deepEqual(names(findInlineTags('#長音ー々 #ｶﾅ')), ['長音ー々', 'ｶﾅ']);
  // 要素をまたぐとき：直前が空白でなければ先頭の # はタグではない
  assert.deepEqual(names(findInlineTags('#a b', false)), []);
  assert.deepEqual(names(findInlineTags('#a #b', false)), ['b']);
});

test('splitFrontmatter: 1 行目が --- で、閉じがあるときだけ', () => {
  assert.deepEqual(splitFrontmatter('---\ntags: a\n---\n本文'), { endLine: 2, lines: ['tags: a'] });
  assert.deepEqual(splitFrontmatter('---\r\na: 1\r\n...\r\n'), { endLine: 2, lines: ['a: 1'] });
  assert.equal(splitFrontmatter('本文\n---\na\n---'), null);
  assert.equal(splitFrontmatter('---\n閉じが無い'), null);
  assert.equal(splitFrontmatter(''), null);
});

test('parseFrontmatterProps / tagsFromProps: よくある形式', () => {
  const props = parseFrontmatterProps([
    'title: "メモ: その1"',
    'tags: [研究, "#日記", 123]',
    'aliases:',
    '  - 別名',
    '- 二つ目',
    'empty:',
    'url: https://example.com/a',
    '# コメント',
    'desc: >',
    '  折り返し',
    '  の文',
  ]);
  assert.deepEqual(props, [
    { key: 'title', list: false, values: ['メモ: その1'] },
    { key: 'tags', list: true, values: ['研究', '#日記', '123'] },
    { key: 'aliases', list: true, values: ['別名', '二つ目'] },
    { key: 'empty', list: false, values: [] },
    { key: 'url', list: false, values: ['https://example.com/a'] },
    { key: 'desc', list: false, values: ['折り返し の文'] },
  ]);
  assert.deepEqual(tagsFromProps(props), ['研究', '日記']);
  assert.deepEqual(tagsFromProps(parseFrontmatterProps(['Tags: a, b c', 'tag: d'])), ['a', 'b', 'c', 'd']);
  assert.deepEqual(tagsFromProps(parseFrontmatterProps(['tags:', '  - "#親/子"', '  - x y'])), ['親/子']);
});

test('maskFrontmatter: frontmatter の行だけ空行にし、行数は変えない', () => {
  const src = '---\ntags: [a]\n---\n- [ ] タスク';
  const { body, fm } = maskFrontmatter(src);
  assert.equal(body, '\n\n\n- [ ] タスク');
  assert.equal(body.split('\n').length, src.split('\n').length);
  assert.deepEqual(fm.tags, ['a']);
  assert.deepEqual(maskFrontmatter('本文'), { body: '本文', fm: null });
});

test('extractTags: frontmatter → 本文、重複は最初の綴り、コードの中は除く', () => {
  const text = [
    '---',
    'tags: [Project]',
    '---',
    '# 見出し #project',
    '本文 #研究 と `#インライン` と #研究/実験',
    '```',
    '#コードブロック',
    '```',
    '~~~',
    '#チルダ',
    '~~~',
    '#最後',
  ].join('\n');
  assert.deepEqual(extractTags(text), ['Project', '研究', '研究/実験', '最後']);
  assert.deepEqual(extractTags(''), []);
  assert.deepEqual(extractTags('#Ａ #ａ'), ['Ａ']); // 大文字小文字（全角）も同じタグ
});

test('summarizeTags / tagTreeRows: 親には子孫のノートも数える。開いた親の子だけ出す', () => {
  const s = summarizeTags([
    ['n1', ['研究/実験', '日記']],
    ['n2', ['研究']],
    ['n3', ['研究/実験/装置']],
  ]);
  assert.deepEqual([...s.get('研究').all].sort(), ['n1', 'n2', 'n3']);
  assert.deepEqual([...s.get('研究').direct], ['n2']);
  assert.equal(s.get('研究/実験').all.size, 2);
  const closed = tagTreeRows(s).sort((a, b) => a.count - b.count);
  assert.deepEqual(closed.map((r) => [r.label, r.count, r.depth, r.hasChildren]), [['日記', 1, 0, false], ['研究', 3, 0, true]]);
  const open = tagTreeRows(s, new Set(['研究', '研究/実験'])).filter((r) => r.key.startsWith('研究'));
  assert.deepEqual(open.map((r) => `${'  '.repeat(r.depth)}${r.label}`), ['研究', '  実験', '    装置']);
  // 名前順（数字は数として比べる）
  const ord = tagTreeRows(summarizeTags([['n', ['b10', 'b9', 'a']]]));
  assert.deepEqual(ord.map((r) => r.name), ['a', 'b9', 'b10']);
});

test('detectTagTrigger: 行頭か空白の後の #+1 文字以上。コードの中は出さない', () => {
  assert.deepEqual(detectTagTrigger('メモ #けん', 7), { start: 4, query: 'けん' });
  assert.deepEqual(detectTagTrigger('a\n#x', 4), { start: 3, query: 'x' });
  assert.equal(detectTagTrigger('メモ #', 4), null);
  assert.equal(detectTagTrigger('# 見出し', 6), null);
  assert.equal(detectTagTrigger('a#b', 3), null);
  assert.equal(detectTagTrigger('`#a', 3), null);
  assert.deepEqual(detectTagTrigger('`c` #a', 6), { start: 5, query: 'a' });
  assert.equal(detectTagTrigger('```\n#a', 6), null);
  assert.deepEqual(detectTagTrigger('```\nx\n```\n#a', 12), { start: 11, query: 'a' });
  assert.equal(detectTagTrigger('#a b', 4), null);
});

test('tagWordEnd: 続くタグの文字の終わり', () => {
  assert.equal(tagWordEnd('#abc def', 2), 4);
  assert.equal(tagWordEnd('#ab', 3), 3);
});

test('rankTagCompletions: 前方一致（階層ごとも）→ 部分一致、件数の多い順。入力中のものだけは除く', () => {
  const s = summarizeTags([
    ['n1', ['研究', 'プロジェクト/研究会']],
    ['n2', ['研究']],
    ['n3', ['共同研究', 'ken']],
    ['me', ['研']],
  ]);
  const r = rankTagCompletions(s, '研', { excludeOnlyIn: 'me' });
  assert.deepEqual(r.map((x) => [x.name, x.count]), [['研究', 2], ['プロジェクト/研究会', 1], ['共同研究', 1]]);
  // 親だけのタグ（直接は付いていない `プロジェクト`）は候補に出さない
  assert.deepEqual(rankTagCompletions(s, 'プロ').map((x) => x.name), ['プロジェクト/研究会']);
  assert.deepEqual(rankTagCompletions(s, 'KEN').map((x) => x.name), ['ken']);
  assert.equal(rankTagCompletions(s, '研', { limit: 1 }).length, 1);
});

test('parseTagQuery: #タグ / tag:タグ / tag:#タグ', () => {
  assert.equal(parseTagQuery('#研究'), '研究');
  assert.equal(parseTagQuery(' tag:研究/実験 '), '研究/実験');
  assert.equal(parseTagQuery('TAG:#a'), 'a');
  assert.equal(parseTagQuery('研究'), null);
  assert.equal(parseTagQuery('#a b'), null);
  assert.equal(parseTagQuery('#123'), null);
});
