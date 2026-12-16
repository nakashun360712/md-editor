// エディタの入力補完ポップアップ。`[[` のリンク（§12.4）と `#` のタグ（§15.5）。
// 候補の絞り込み・並べ替えは links.js / tags.js（純粋関数）。
import { detectLinkTrigger, rankCompletions } from './links.js';
import { detectTagTrigger, rankTagCompletions, tagWordEnd } from './tags.js';

/**
 * 補完の種類ごとの部品。
 * @typedef {object} CompletionSource
 * @property {string} key
 * @property {(text: string, caret: number) => ({start: number, query: string} | null)} detect
 * @property {(trigger) => ({label: string, dir: string}[] | null)} list 候補。索引が未完成なら null（「読み込み中…」）
 * @property {(item, trigger, text: string, end: number) => {start: number, end: number, text: string, caret: number}} apply
 * @property {(fn: () => void) => void} onChange 索引が変わったとき
 */

/** `[[` のリンク（§12.4） */
export function linkSource(vault) {
  return {
    key: 'link',
    detect: detectLinkTrigger,
    list(t) {
      const index = vault.get();
      return index ? rankCompletions(index, t.query) : null;
    },
    apply(it, t, text, end) {
      const hasClose = text.slice(end, end + 2) === ']]'; // すでに ]] があれば重ねない
      return { start: t.start, end, text: hasClose ? it.insert : `${it.insert}]]`, caret: t.start + it.insert.length + 2 };
    },
    onChange: (fn) => vault.onChange(fn),
  };
}

/**
 * `#` のタグ（§15.5）
 * @param {object} tagIndex createTagIndex の戻り値
 * @param {() => (string | null)} getDocId 開いているノートの id（入力中の文字列そのものを候補から除くため）
 */
export function tagSource(tagIndex, getDocId) {
  return {
    key: 'tag',
    detect: detectTagTrigger,
    list(t) {
      const summary = tagIndex.summary();
      const items = rankTagCompletions(summary, t.query, { excludeOnlyIn: getDocId() }).map((r) => ({
        label: `#${r.name}`,
        dir: `${r.count}件`,
        insert: r.name,
      }));
      if (!items.length && tagIndex.getStatus().status !== 'ready' && !summary.size) return null;
      return items;
    },
    apply(it, t, text, end) {
      const wordEnd = tagWordEnd(text, end);
      const next = text.charAt(wordEnd);
      const pad = next === '' || /\s/.test(next) ? '' : ' '; // 直後が空白・行末でなければ空白を1つ
      return { start: t.start, end: wordEnd, text: it.insert + pad, caret: t.start + it.insert.length + pad.length };
    },
    onChange: (fn) => tagIndex.onChange(fn),
  };
}

/**
 * @param {object} o
 * @param {HTMLTextAreaElement} o.textarea
 * @param {CompletionSource[]} o.sources 先に並べたものを優先する
 * @param {(start: number, end: number, text: string, caret: number) => void} o.replaceRange 本文の置き換え（undo を保つ）
 * @returns {{handleKey: (e: KeyboardEvent) => boolean, close: () => void, isOpen: () => boolean}}
 */
export function createCompletion({ textarea, sources, replaceRange }) {
  const popup = document.createElement('div');
  popup.id = 'link-popup';
  popup.setAttribute('role', 'listbox');
  popup.hidden = true;
  document.body.appendChild(popup);

  let items = [];
  let sel = 0;
  let trigger = null;
  let source = null;
  let shown = false; // 候補または「読み込み中…」を表示中
  let lastKey = '';
  let dismissed = ''; // Esc で閉じた `開始位置:クエリ`。同じ状態では開き直さない

  const vv = window.visualViewport;
  const compactMQ = window.matchMedia('(max-width: 767.98px), (pointer: coarse)');

  function close() {
    shown = false;
    items = [];
    trigger = null;
    source = null;
    lastKey = '';
    popup.hidden = true;
    popup.replaceChildren();
  }

  function note(text) {
    const d = document.createElement('div');
    d.className = 'lp-note';
    d.textContent = text;
    return d;
  }

  function render() {
    popup.replaceChildren();
    if (!items.length) {
      popup.appendChild(note('読み込み中…'));
      return;
    }
    items.forEach((it, i) => {
      const row = document.createElement('div');
      row.className = `lp-item${i === sel ? ' selected' : ''}`;
      row.setAttribute('role', 'option');
      row.dataset.i = String(i);
      const name = document.createElement('span');
      name.className = 'lp-name';
      name.textContent = it.label;
      const dir = document.createElement('span');
      dir.className = 'lp-dir';
      dir.textContent = it.dir;
      row.append(name, dir);
      popup.appendChild(row);
    });
  }

  function markSelected() {
    [...popup.querySelectorAll('.lp-item')].forEach((row, i) => {
      row.classList.toggle('selected', i === sel);
      if (i === sel) row.scrollIntoView({ block: 'nearest' });
    });
  }

  /** textarea 内の位置 pos の画面上の矩形（ミラー div で測る） */
  function caretRect(pos) {
    const cs = getComputedStyle(textarea);
    const mirror = document.createElement('div');
    for (const p of [
      'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle',
      'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'tabSize', 'textIndent',
    ]) mirror.style[p] = cs[p];
    Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', overflow: 'hidden' });
    mirror.textContent = textarea.value.slice(0, pos);
    const mark = document.createElement('span');
    mark.textContent = '​';
    mirror.appendChild(mark);
    document.body.appendChild(mirror);
    const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const t = textarea.getBoundingClientRect();
    const rect = {
      left: t.left + mark.offsetLeft - textarea.scrollLeft,
      top: t.top + mark.offsetTop - textarea.scrollTop,
      height: lineHeight,
    };
    mirror.remove();
    return rect;
  }

  function position() {
    if (!shown) return;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const ox = vv ? vv.offsetLeft : 0;
    const oy = vv ? vv.offsetTop : 0;
    popup.hidden = false;
    if (compactMQ.matches) {
      // iPhone など：見えている領域（ソフトウェアキーボードの上）の下端に固定する
      popup.style.maxHeight = `${Math.max(120, Math.min(260, vh * 0.4))}px`;
      popup.style.width = `${vw - 16}px`;
      popup.style.left = `${ox + 8}px`;
      popup.style.top = `${oy + vh - popup.offsetHeight - 8}px`;
      return;
    }
    const width = Math.min(420, vw - 16);
    popup.style.width = `${width}px`;
    popup.style.maxHeight = '260px';
    const rect = caretRect(textarea.selectionStart);
    const h = popup.offsetHeight;
    let top = rect.top + rect.height + 4;
    if (top + h > oy + vh - 8) top = Math.max(oy + 8, rect.top - h - 4); // 下に収まらなければ上に出す
    const left = Math.min(Math.max(ox + 8, rect.left), ox + vw - width - 8);
    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  /** textarea の状態を見て、出す / 更新 / 閉じるを決める。force: 索引が変わったとき */
  function update(force = false) {
    if (textarea.readOnly || document.activeElement !== textarea || textarea.selectionStart !== textarea.selectionEnd) {
      close();
      return;
    }
    let t = null;
    let src = null;
    for (const s of sources) {
      t = s.detect(textarea.value, textarea.selectionStart);
      if (t) {
        src = s;
        break;
      }
    }
    if (!t) {
      dismissed = '';
      close();
      return;
    }
    const key = `${src.key}:${t.start}:${t.query}`;
    if (dismissed === key) return;
    dismissed = '';
    trigger = t;
    source = src;
    if (key === lastKey && !force) {
      position();
      return;
    }
    lastKey = key;
    const list = src.list(t);
    if (!list) {
      items = [];
      shown = true;
      render();
      position();
      return;
    }
    items = list;
    if (!items.length) {
      close();
      return;
    }
    sel = 0;
    shown = true;
    render();
    position();
  }

  function choose(i) {
    const it = items[i];
    if (!it || !trigger || !source) return;
    const src = source;
    const r = src.apply(it, trigger, textarea.value, textarea.selectionEnd);
    close();
    // 選んだ直後にカーソルがまだ候補の出る位置にある（行末の `#タグ` など）なら、打ち直すまで出さない。
    // replaceRange の中で input が同期的に発火するので、置き換える前に決めておく
    const v = textarea.value;
    const after = src.detect(v.slice(0, r.start) + r.text + v.slice(r.end), r.caret);
    if (after) dismissed = `${src.key}:${after.start}:${after.query}`;
    replaceRange(r.start, r.end, r.text, r.caret);
  }

  /** エディタの keydown から最初に呼ぶ。処理したら true（エディタ側は何もしない） */
  function handleKey(e) {
    if (!shown) return false;
    if (e.isComposing || e.keyCode === 229) return false; // IME 変換中は横取りしない
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (trigger && source) dismissed = `${source.key}:${trigger.start}:${trigger.query}`;
      close();
      return true;
    }
    if (!items.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      markSelected();
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
      e.preventDefault();
      choose(sel);
      return true;
    }
    return false;
  }

  // 候補を押してもテキストエリアのフォーカス（= キーボード）を外さない
  popup.addEventListener('mousedown', (e) => e.preventDefault());
  popup.addEventListener('click', (e) => {
    const row = e.target.closest('.lp-item');
    if (!row || !trigger) return;
    choose(Number(row.dataset.i));
    textarea.focus();
  });

  const onKeyup = (e) => {
    if (e.key === 'Escape' || (shown && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key))) return;
    update();
  };
  textarea.addEventListener('input', () => update());
  textarea.addEventListener('keyup', onKeyup);
  textarea.addEventListener('click', () => update());
  textarea.addEventListener('compositionend', () => update());
  textarea.addEventListener('blur', () => close());
  textarea.addEventListener('scroll', () => position());
  document.addEventListener('selectionchange', () => {
    if (document.activeElement === textarea) update();
  });
  window.addEventListener('resize', () => position());
  if (vv) {
    vv.addEventListener('resize', position);
    vv.addEventListener('scroll', position);
  }
  for (const s of sources) {
    s.onChange(() => {
      if (shown || document.activeElement === textarea) update(true);
    });
  }

  return { handleKey, close, isOpen: () => shown };
}
