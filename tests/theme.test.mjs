import test from 'node:test';
import assert from 'node:assert/strict';
import { THEME_COLORS, contrast, normalizeTheme, themeCss, themePalette, themeRecord } from '../js/theme.js';

test('contrast: 白と黒は 21', () => {
  assert.equal(Math.round(contrast('#ffffff', '#000000')), 21);
});

test('normalizeTheme: 壊れた値は標準に戻す', () => {
  const std = { color: null, scheme: 'auto' };
  for (const v of [null, undefined, 'x', 3, {}, { color: 'red', scheme: 'neon' }, { color: '#fff' }, { color: '#12345g' }, { color: '#123456}' }]) {
    assert.deepEqual(normalizeTheme(v), std);
  }
  assert.deepEqual(normalizeTheme({ color: '#AABBCC', scheme: 'dark' }), { color: '#aabbcc', scheme: 'dark' });
});

test('themePalette: どの色でも文字として読める', () => {
  const colors = [...THEME_COLORS.map((c) => c.color).filter(Boolean), '#ffffff', '#000000', '#ffff00', '#00ff00', '#0000ff', '#808080'];
  for (const [mode, bg] of [['light', '#ffffff'], ['dark', '#1a1b1e']]) {
    for (const c of colors) {
      const p = themePalette(c, mode);
      assert.ok(contrast(p.accent, bg) >= 4.5, `${c} ${mode} 本文`);
      assert.ok(contrast(p.accent, p.bgAlt) >= 4.5, `${c} ${mode} サイドバー`);
      assert.ok(contrast(p.accent, p.accentFg) >= 4.5, `${c} ${mode} ボタン`);
    }
  }
});

test('themePalette: 十分読める色は変えない', () => {
  assert.equal(themePalette('#7a1fa2', 'light').accent, '#7a1fa2');
});

test('themeCss: 標準は空、色を選んだときは画面だけに効く', () => {
  assert.equal(themeCss({ color: null, scheme: 'dark' }), '');
  const css = themeCss({ color: '#2e8b57' });
  assert.match(css, /--accent:#/);
  assert.equal(css.match(/@media/g).length, css.match(/@media screen/g).length);
});

test('themeRecord: css も一緒に保存する', () => {
  const r = themeRecord({ color: '#2e8b57', scheme: 'light' });
  assert.equal(r.scheme, 'light');
  assert.equal(r.css, themeCss(r));
});
