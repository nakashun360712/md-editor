// サイドバーのタグ一覧（§15.4）。タグの木（入れ子は開閉）→ タグを押すとそのタグのノート一覧。
import { tagTreeRows, tagKey } from './tags.js';

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/**
 * @param {object} o
 * @param {HTMLElement} o.el 描画先
 * @param {object} o.tagIndex createTagIndex の戻り値
 * @param {object} o.vault createVaultIndex の戻り値（ノートの名前とパス）
 * @param {(entry) => void} o.onOpen ノートを開く
 * @param {() => string} o.rootName ルートフォルダの名前（ルート直下のノートのフォルダ表示）
 */
export function createTagPanel({ el, tagIndex, vault, onOpen, rootName }) {
  const expanded = new Set();
  let selected = null; // 表示中のタグ名（null ならタグの木）
  let visible = false;
  let activeId = null;

  function statusLine() {
    const s = tagIndex.getStatus();
    if (s.status === 'loading') return h('p', 'tree-loading', `タグを読み込み中… ${s.done}/${s.total}`);
    if (s.status === 'idle') return h('p', 'tree-loading', 'タグを読み込み中…');
    return null;
  }

  function renderTree() {
    const rows = tagTreeRows(tagIndex.summary(), expanded);
    const status = statusLine();
    el.replaceChildren();
    if (status) el.appendChild(status);
    if (!rows.length) {
      if (!status) el.appendChild(h('p', 'tree-loading', 'タグの付いたノートはありません'));
      return;
    }
    const list = h('div', 'tag-list');
    for (const r of rows) {
      const row = h('div', 'tag-row');
      row.style.paddingLeft = `${8 + r.depth * 14}px`;
      const caret = h('button', 'tag-caret', r.hasChildren ? (r.expanded ? '▾' : '▸') : '');
      caret.type = 'button';
      if (r.hasChildren) {
        caret.setAttribute('aria-label', `${r.name} を${r.expanded ? '閉じる' : '開く'}`);
        caret.addEventListener('click', () => {
          if (expanded.has(r.key)) expanded.delete(r.key);
          else expanded.add(r.key);
          render();
        });
      } else {
        caret.disabled = true;
        caret.tabIndex = -1;
      }
      const name = h('button', 'tag-name');
      name.type = 'button';
      name.append(h('span', 'tag-label', `#${r.label}`), h('span', 'tag-count', String(r.count)));
      name.title = `#${r.name}`;
      name.addEventListener('click', () => showTag(r.name));
      row.append(caret, name);
      list.appendChild(row);
    }
    el.appendChild(list);
  }

  function renderNotes() {
    const index = vault.get();
    const ids = tagIndex.noteIds(selected);
    const name = tagIndex.displayName(selected);
    el.replaceChildren();
    const head = h('div', 'tag-head');
    const back = h('button', 'btn small', '← タグ一覧');
    back.type = 'button';
    back.addEventListener('click', () => {
      selected = null;
      render();
    });
    head.append(back, h('span', 'tag-title', `#${name}（${ids.size}件）`));
    el.appendChild(head);
    const status = statusLine();
    if (status) el.appendChild(status);
    const notes = [];
    if (index) {
      const byId = new Map(index.files.map((x) => [x.id, x]));
      for (const id of ids) {
        const e = byId.get(id);
        if (e) notes.push(e);
      }
    }
    notes.sort((a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true }) || a.path.localeCompare(b.path));
    if (!notes.length) {
      if (!status) el.appendChild(h('p', 'tree-loading', 'このタグの付いたノートはありません'));
      return;
    }
    for (const e of notes) {
      const b = h('button', 'result');
      b.type = 'button';
      if (e.id === activeId) b.classList.add('active');
      b.append(h('span', 'result-name', e.name.replace(/\.md$/i, '')), h('span', 'result-path', dirOf(e.path) || rootName()));
      b.addEventListener('click', () => onOpen(e));
      el.appendChild(b);
    }
  }

  function render() {
    if (!visible) return;
    if (selected) renderNotes();
    else renderTree();
  }

  /** タグのノート一覧を出す。入れ子の親は開いておく（戻ったときに見えるように） */
  function showTag(name) {
    selected = name;
    const key = tagKey(name);
    const parts = key.split('/');
    for (let i = 1; i < parts.length; i++) expanded.add(parts.slice(0, i).join('/'));
    render();
    if (el.parentElement) el.parentElement.scrollTop = 0; // スクロールするのはサイドバーの本体
  }

  let pending = false;
  tagIndex.onChange(() => {
    if (!visible || pending) return;
    pending = true; // 読み込み中は通知が多いので、描画はフレームごとに1回
    requestAnimationFrame(() => {
      pending = false;
      render();
    });
  });

  return {
    setVisible(v) {
      visible = v;
      el.hidden = !v;
      render();
    },
    showTag,
    /** タグの木に戻す */
    reset() {
      selected = null;
      expanded.clear();
      render();
    },
    setActive(id) {
      activeId = id;
      if (visible && selected) render();
    },
  };
}
