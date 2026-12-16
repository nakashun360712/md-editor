import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, replaceColorVars, preToHtml, displaySize, fitWithin } from '../js/export-html.js';

test('escapeHtml', () => {
  assert.equal(escapeHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  assert.equal(escapeHtml(null), '');
});

test('replaceColorVars: 赤・橙・黄を実際の色にする', () => {
  assert.equal(replaceColorVars('color: var(--color-red); font-weight:600'), 'color: #c62828; font-weight:600');
  assert.equal(replaceColorVars('color:var(--color-orange)'), 'color:#c25e00');
  assert.equal(replaceColorVars('color:var(--color-yellow);x:var(--color-yellow)'), 'color:#9a7400;x:#9a7400');
  assert.equal(replaceColorVars('color:blue'), 'color:blue');
});

test('preToHtml: 改行は <br>、連続する空白・行頭の空白・タブは nbsp、単独の空白は残す', () => {
  assert.equal(preToHtml('a b\nc'), 'a b<br>c');
  assert.equal(preToHtml('  x  y'), '&nbsp;&nbsp;x&nbsp;&nbsp;y');
  assert.equal(preToHtml(' x'), '&nbsp;x');
  assert.equal(preToHtml('\tx'), '&nbsp;&nbsp;x');
  assert.equal(preToHtml('a\r\nb\n'), 'a<br>b');
  assert.equal(preToHtml('<b> & </b>'), '&lt;b&gt; &amp; &lt;/b&gt;');
});

test('displaySize: width 属性と naturalWidth の小さいほう、上限 600、縦横比を保つ', () => {
  assert.deepEqual(displaySize(1000, 500), { width: 600, height: 300 });
  assert.deepEqual(displaySize(1000, 500, 200), { width: 200, height: 100 });
  assert.deepEqual(displaySize(100, 50, 300), { width: 100, height: 50 });
  assert.deepEqual(displaySize(100, 50, null), { width: 100, height: 50 });
  assert.deepEqual(displaySize(300, 100, 0), { width: 300, height: 100 });
});

test('fitWithin: 長辺が上限以下になるよう縮小し、拡大はしない', () => {
  assert.deepEqual(fitWithin(2800, 1400, 1400), { width: 1400, height: 700 });
  assert.deepEqual(fitWithin(500, 3000, 900), { width: 150, height: 900 });
  assert.deepEqual(fitWithin(100, 50, 1400), { width: 100, height: 50 });
});
