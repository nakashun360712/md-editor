import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pdfTitle, waitForImages } from '../js/print.js';

test('pdfTitle: 末尾の .md を取る（大文字小文字は無視）', () => {
  assert.equal(pdfTitle('メモ.md'), 'メモ');
  assert.equal(pdfTitle('note.MD'), 'note');
  assert.equal(pdfTitle('note.Md'), 'note');
});

test('pdfTitle: 途中の .md は残す', () => {
  assert.equal(pdfTitle('a.md.backup'), 'a.md.backup');
  assert.equal(pdfTitle('a.md.md'), 'a.md');
});

test('pdfTitle: 禁止文字と制御文字を _ にする', () => {
  assert.equal(pdfTitle('a/b\\c:d*e?f"g<h>i|j.md'), 'a_b_c_d_e_f_g_h_i_j');
  assert.equal(pdfTitle('a\u0000b\nc'), 'a_b_c');
});

test('pdfTitle: trim して、空なら「ノート」', () => {
  assert.equal(pdfTitle('  x  .md'), 'x');
  assert.equal(pdfTitle('.md'), 'ノート');
  assert.equal(pdfTitle('   '), 'ノート');
  assert.equal(pdfTitle(''), 'ノート');
  assert.equal(pdfTitle(undefined), 'ノート');
});

test('pdfTitle: 日本語はそのまま', () => {
  assert.equal(pdfTitle('2026-12-16 日報.md'), '2026-12-16 日報');
});

/** 偽の img（EventTarget）と root */
function fakeImg(complete = false) {
  const img = new EventTarget();
  img.complete = complete;
  return img;
}
const fakeRoot = (imgs) => ({ querySelectorAll: () => imgs });

test('waitForImages: 0枚なら即 true', async () => {
  assert.equal(await waitForImages(fakeRoot([]), 50), true);
});

test('waitForImages: すべて完了済みなら true', async () => {
  assert.equal(await waitForImages(fakeRoot([fakeImg(true), fakeImg(true)]), 50), true);
});

test('waitForImages: 途中で load / error が来れば、全部そろった時点で true', async () => {
  const a = fakeImg();
  const b = fakeImg();
  const c = fakeImg(true);
  const p = waitForImages(fakeRoot([a, b, c]), 1000);
  setTimeout(() => a.dispatchEvent(new Event('load')), 5);
  setTimeout(() => b.dispatchEvent(new Event('error')), 10);
  assert.equal(await p, true);
});

test('waitForImages: 時間切れなら false', async () => {
  const a = fakeImg();
  const b = fakeImg();
  const p = waitForImages(fakeRoot([a, b]), 30);
  setTimeout(() => a.dispatchEvent(new Event('load')), 5);
  assert.equal(await p, false);
});
