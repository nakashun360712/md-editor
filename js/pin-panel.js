// サイドバーの「ピン留め」欄（§16.3）。ファイル表示のツリーの上に出す。無ければ出さない。
import { pathKey, pinLabel, headingOf } from './bookmarks.js';
import { storage } from './config.js';
import { toast } from './ui.js';

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * @param {object} o
 * @param {HTMLElement} o.el 描画先
 * @param {object} o.pins createPins の戻り値
 * @param {object} o.vault createVaultIndex の戻り値（パス → ノート）
 * @param {(entry, opts?: {heading?: string}) => void} o.onOpen ノートを開く
 */
export function createPinPanel({ el, pins, vault, onOpen }) {
  let activeId = null;
  let collapsed = !!storage.get('pinsCollapsed', false);

  /** パスからノートを探す。索引ができていなければ undefined、無ければ null */
  function entryOf(path) {
    const index = vault.get();
    if (!index) return undefined;
    return index.byPath.get(pathKey(path)) || null;
  }

  async function open(pin) {
    let e = entryOf(pin.path);
    if (e === undefined) {
      await vault.whenReady();
      e = entryOf(pin.path);
    }
    if (!e) {
      toast(`ノートが見つかりません: ${pin.path}`, { error: true });
      return;
    }
    const heading = headingOf(pin.subpath);
    onOpen(e, heading ? { heading } : undefined);
  }

  function render() {
    const list = pins.list();
    const status = pins.getStatus();
    el.replaceChildren();
    if (!list.length && status !== 'invalid') {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const head = h('button', 'pins-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(!collapsed));
    head.append(h('span', 'tree-caret', collapsed ? '▸' : '▾'), h('span', 'pins-title', 'ピン留め'), h('span', 'tag-count', String(list.length)));
    head.addEventListener('click', () => {
      collapsed = !collapsed;
      storage.set('pinsCollapsed', collapsed);
      render();
    });
    el.appendChild(head);
    if (collapsed) return;
    if (status === 'invalid') {
      el.appendChild(h('p', 'tree-loading', '.obsidian/bookmarks.json を読めませんでした（形式が正しくありません）'));
      return;
    }
    const ul = h('ul', 'tree-list');
    for (const pin of list) {
      const e = entryOf(pin.path);
      const li = h('li', 'tree-item');
      const row = h('div', 'tree-row file pin-row');
      if (e && e.id === activeId && !pin.subpath) row.classList.add('active');
      if (e === null) row.classList.add('missing');
      row.title = e === null ? `見つかりません: ${pin.path}` : pin.path;
      row.append(h('span', 'tree-caret', ''), h('span', 'tree-icon', '📌'), h('span', 'tree-name', pinLabel(pin)));
      const off = h('button', 'tree-more', '✕');
      off.type = 'button';
      off.title = 'ピン留めを外す';
      off.setAttribute('aria-label', `${pinLabel(pin)} のピン留めを外す`);
      off.addEventListener('click', (ev) => {
        ev.stopPropagation();
        pins.unpin(pin.path, pin.subpath);
      });
      row.appendChild(off);
      row.addEventListener('click', () => open(pin));
      li.appendChild(row);
      ul.appendChild(li);
    }
    el.appendChild(ul);
  }

  pins.onChange(render);
  vault.onChange(render);

  return {
    render,
    setActive(id) {
      activeId = id;
      render();
    },
  };
}
