import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTabs, restoreTabs, openTab, closeTab, renameTab } from '../js/tabs.js';

const n = (id) => ({ id, name: `${id}.md` });
const ids = (s) => s.list.map((t) => t.id).join('') + ':' + s.activeId;
const make = (str, active) => ({ list: [...str].map(n), activeId: active });

test('openTab: 今のタブを置き換える・右に足す・すでにあれば切り替える', () => {
  assert.equal(ids(openTab(emptyTabs(), n('a'))), 'a:a');
  assert.equal(ids(openTab(make('abc', 'b'), n('x'))), 'axc:x');
  assert.equal(ids(openTab(make('abc', 'b'), n('x'), { newTab: true })), 'abxc:x');
  assert.equal(ids(openTab(make('abc', 'b'), n('c'))), 'abc:c');
  assert.equal(ids(openTab(make('abc', 'b'), n('a'), { newTab: true })), 'abc:a');
  assert.equal(ids(openTab({ list: [n('a')], activeId: null }, n('b'))), 'ab:b');
});

test('closeTab: 選んでいたタブなら右隣、無ければ左隣', () => {
  assert.equal(ids(closeTab(make('abc', 'b'), 'b')), 'ac:c');
  assert.equal(ids(closeTab(make('abc', 'c'), 'c')), 'ab:b');
  assert.equal(ids(closeTab(make('abc', 'b'), 'a')), 'bc:b');
  assert.equal(ids(closeTab(make('a', 'a'), 'a')), ':null');
  const s = make('ab', 'a');
  assert.equal(closeTab(s, 'zz'), s);
});

test('renameTab / restoreTabs', () => {
  assert.equal(renameTab(make('ab', 'a'), 'b', '新.md').list[1].name, '新.md');
  assert.equal(ids(restoreTabs([n('a'), n('b'), n('a'), null, { id: 1 }], 'b')), 'ab:b');
  assert.equal(ids(restoreTabs([n('a'), n('b')], 'x')), 'ab:a');
  for (const bad of [null, 'x', {}, []]) assert.deepEqual(restoreTabs(bad, 'a'), emptyTabs());
});
