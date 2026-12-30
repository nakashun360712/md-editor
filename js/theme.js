// テーマの色と明るさ（§5.7）。色の計算は純粋関数、反映だけ DOM を使う。
// 画面が出る前の反映は index.html の <head> の小さなスクリプトが、保存済みの css を使って行う。

/** 選べる色。color が null のものは標準（style.css の色をそのまま使う） */
export const THEME_COLORS = [
  { label: '青（標準）', color: null, swatch: '#3b6fd8' },
  { label: '水色', color: '#0e86b0' },
  { label: '緑', color: '#2e8b57' },
  { label: 'オレンジ', color: '#d9730d' },
  { label: '赤', color: '#d1343b' },
  { label: 'ピンク', color: '#d6458b' },
  { label: '紫', color: '#7c5cd6' },
  { label: 'グレー', color: '#5f6672' },
];

export const THEME_SCHEMES = [
  { label: '自動', value: 'auto' },
  { label: 'ライト', value: 'light' },
  { label: 'ダーク', value: 'dark' },
];

const DEFAULT_META = '#3b6fd8';
const BASE = {
  light: { bg: '#ffffff', border: '#d9dce1', altMix: 0.07, hover: 0.1 },
  dark: { bg: '#1a1b1e', border: '#3a3c41', altMix: 0.08, hover: 0.16 },
};
const MIN_CONTRAST = 4.5; // WCAG AA（本文の文字）

const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** base に color を ratio（0〜1）だけ混ぜる */
export function mix(base, color, ratio) {
  const b = toRgb(base);
  const c = toRgb(color);
  return toHex(b.map((v, i) => v + (c[i] - v) * ratio));
}

function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** 保存値を検査して {color, scheme} にそろえる。壊れた値は標準に戻す */
export function normalizeTheme(value) {
  const v = value && typeof value === 'object' ? value : {};
  const color = typeof v.color === 'string' && /^#[0-9a-f]{6}$/i.test(v.color) ? v.color.toLowerCase() : null;
  const scheme = THEME_SCHEMES.some((s) => s.value === v.scheme) ? v.scheme : 'auto';
  return { color, scheme };
}

/** 選んだ色から、その明るさで使う色一式を作る。文字として読みにくければ黒 / 白を少しずつ混ぜて寄せる */
export function themePalette(color, mode) {
  const base = BASE[mode];
  const toward = mode === 'light' ? '#000000' : '#ffffff';
  let palette;
  for (let step = 0; step <= 50; step++) {
    const accent = mix(color, toward, step / 50);
    const bgAlt = mix(base.bg, accent, base.altMix);
    palette = {
      accent,
      accentFg: contrast(accent, '#ffffff') >= contrast(accent, '#101114') ? '#ffffff' : '#101114',
      bgAlt,
      border: mix(base.border, accent, 0.15),
      hover: `rgba(${toRgb(accent).join(', ')}, ${base.hover})`,
    };
    // 文字が乗る背景：本文、サイドバー、タグの薄い塗り
    const backgrounds = [base.bg, bgAlt, mix(base.bg, accent, base.hover)];
    if (backgrounds.every((bg) => contrast(accent, bg) >= MIN_CONTRAST)) break;
  }
  return palette;
}

/** 選んだ色を反映する CSS。標準の色なら空。印刷（PDF）には効かせない */
export function themeCss(value) {
  const { color } = normalizeTheme(value);
  if (!color) return '';
  const vars = (mode) => {
    const p = themePalette(color, mode);
    return `--accent:${p.accent};--accent-fg:${p.accentFg};--bg-alt:${p.bgAlt};--border:${p.border};--hover:${p.hover}`;
  };
  const dark = vars('dark');
  return (
    `@media screen{:root{${vars('light')}}:root[data-scheme="dark"]{${dark}}}` +
    `@media screen and (prefers-color-scheme:dark){:root:not([data-scheme="light"]){${dark}}}`
  );
}

/** 画面に反映する */
export function applyTheme(value, doc = document) {
  const theme = normalizeTheme(value);
  let style = doc.getElementById('theme-style');
  if (!style) {
    style = doc.createElement('style');
    style.id = 'theme-style';
    doc.head.appendChild(style);
  }
  style.textContent = themeCss(theme);
  if (theme.scheme === 'auto') delete doc.documentElement.dataset.scheme;
  else doc.documentElement.dataset.scheme = theme.scheme;
  const meta = doc.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme.color ? themePalette(theme.color, 'light').accent : DEFAULT_META;
}

/** localStorage に保存する値。css は次の起動で画面が出る前に使う */
export function themeRecord(value) {
  const theme = normalizeTheme(value);
  return { ...theme, css: themeCss(theme) };
}
