// 開いているノートのタブ（仕様は docs/SPEC.md §21）。前半は DOM に依存しない純粋関数、後半はタブの表示。
// タブが持つのは id と名前だけ。本文は今までどおりエディタが1つだけ持ち、切り替えるたびに保存してから読み込む。

/**
 * @typedef {{id: string, name: string}} Tab
 * @typedef {{list: Tab[], activeId: string | null}} TabState
 */
export const emptyTabs = () => ({ list: [], activeId: null });

/** 保存しておいた内容から復元する（壊れていれば空） */
export function restoreTabs(saved, activeId) {
  const seen = new Set();
  const list = (Array.isArray(saved) ? saved : [])
    .filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string' && !seen.has(t.id) && seen.add(t.id))
    .map((t) => ({ id: t.id, name: t.name }));
  if (!list.length) return emptyTabs();
  return { list, activeId: seen.has(activeId) ? activeId : list[0].id };
}

/** ノートを開いた。すでにタブがあればそれを選ぶ。無ければ、newTab なら今のタブの右に足し、そうでなければ今のタブを置き換える */
export function openTab(state, { id, name }, { newTab = false } = {}) {
  const tab = { id, name };
  const list = [...state.list];
  const have = list.findIndex((t) => t.id === id);
  const cur = list.findIndex((t) => t.id === state.activeId);
  if (have >= 0) list[have] = tab;
  else if (cur < 0) list.push(tab);
  else list.splice(newTab ? cur + 1 : cur, newTab ? 0 : 1, tab);
  return { list, activeId: id };
}

/** タブを閉じる。選んでいたタブなら右隣（無ければ左隣）を選ぶ */
export function closeTab(state, id) {
  const i = state.list.findIndex((t) => t.id === id);
  if (i < 0) return state;
  const list = state.list.filter((t) => t.id !== id);
  if (state.activeId !== id) return { ...state, list };
  const next = list[i] || list[i - 1] || null;
  return { list, activeId: next ? next.id : null };
}

export function renameTab(state, id, name) {
  return { ...state, list: state.list.map((t) => (t.id === id ? { id, name } : t)) };
}

/**
 * タブの列を描く。1つ以下なら隠す（これまでと同じ見た目のまま使えるように）
 * @param {object} o
 * @param {HTMLElement} o.el
 * @param {(id: string) => void} o.onSelect
 * @param {(id: string) => void} o.onClose
 */
export function createTabBar({ el, onSelect, onClose }) {
  return {
    render({ list, activeId }) {
      el.hidden = list.length < 2;
      el.replaceChildren();
      if (el.hidden) return;
      for (const t of list) {
        const on = t.id === activeId;
        const label = t.name.replace(/\.md$/i, '');
        const box = document.createElement('div');
        box.className = on ? 'note-tab active' : 'note-tab';
        const name = document.createElement('button');
        name.type = 'button';
        name.className = 'note-tab-name';
        name.textContent = label;
        name.title = label;
        if (on) name.setAttribute('aria-current', 'page');
        name.addEventListener('click', () => onSelect(t.id));
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'note-tab-close';
        close.textContent = '×';
        close.setAttribute('aria-label', `${label} のタブを閉じる`);
        close.addEventListener('click', () => onClose(t.id));
        // 中ボタンでも閉じる
        box.addEventListener('auxclick', (e) => {
          if (e.button === 1) onClose(t.id);
        });
        box.append(name, close);
        el.appendChild(box);
        if (on) box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
  };
}
