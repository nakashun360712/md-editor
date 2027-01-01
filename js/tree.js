// サイドバーのフォルダツリー・検索・新規作成・名前変更・削除。
import { FOLDER_MIME, isVisibleEntry } from './md-utils.js';
import { promptText, confirmDialog, choiceDialog, toast } from './ui.js';
import { parseTagQuery } from './tags.js';

const MAX_DEPTH = 20;

/** id → メタデータのキャッシュと、ルートからの祖先たどり */
export function createMetaCache(drive) {
  const map = new Map();

  async function get(id) {
    if (map.has(id)) return map.get(id);
    const m = await drive.getMetadata(id);
    map.set(id, m);
    return m;
  }

  return {
    get,
    put(m) {
      map.set(m.id, m);
    },
    invalidate(id) {
      map.delete(id);
    },
    clear() {
      map.clear();
    },
    /**
     * folderId の祖先をたどり、ルート直下から folderId までのフォルダのメタデータ配列を返す。
     * folderId がルート自身なら []。ルート配下でなければ（最大20階層）null。
     */
    async chain(folderId, rootId) {
      const out = [];
      let cur = folderId;
      for (let i = 0; i <= MAX_DEPTH; i++) {
        if (cur === rootId) return out.reverse();
        const m = await get(cur);
        out.push(m);
        cur = m.parents && m.parents[0];
        if (!cur) return null;
      }
      return null;
    },
    /** id が ancestorId の配下（自身を含む）か */
    async isInside(id, ancestorId) {
      let cur = id;
      for (let i = 0; i <= MAX_DEPTH && cur; i++) {
        if (cur === ancestorId) return true;
        try {
          const m = await get(cur);
          cur = m.parents && m.parents[0];
        } catch {
          return false;
        }
      }
      return false;
    },
  };
}

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * @param {object} o
 * @param {HTMLElement} o.treeEl ツリー表示領域
 * @param {HTMLElement} o.resultsEl 検索結果表示領域
 * @param {HTMLElement} [o.browseEl] 検索中に隠す領域（ツリーとピン留め欄。省略時は treeEl）
 * @param {HTMLInputElement} o.searchEl
 * @param {object} o.buttons {newNote, newFolder, reload}
 * @param {object} o.drive
 * @param {ReturnType<typeof createMetaCache>} o.meta
 * @param {(entry) => void} o.onOpen ノートを開く
 * @param {(entry) => void} o.onRenamed
 * @param {(entry) => void} o.onDeleted
 * @param {(change: {type: 'add', file: object} | {type: 'rename', id: string, name: string, oldName: string, parentId: string, isFolder: boolean} | {type: 'remove', id: string, name: string, parentId: string, isFolder: boolean} | {type: 'reload'}) => void} [o.onVaultChange]
 *   ツリーの操作で作成・名前変更・削除・再読み込みがあった（vault の索引とピン留めの更新用）
 * @param {(entry, parentId: string) => Promise<{label: string, run: () => void}[]>} [o.menuItems] 「…」メニューに足す項目（ノートのピン留めなど）
 * @param {(tagName: string) => void} [o.onTagSearch] 検索欄に `#タグ` / `tag:タグ` が入力された（§15.4）
 * @param {() => void} [o.onTextSearch] 全文検索を始める（タグ表示中ならファイル表示に戻す）
 */
export function createTree({ treeEl, resultsEl, browseEl = treeEl, searchEl, buttons, drive, meta, onOpen, onRenamed, onDeleted, onVaultChange, onTagSearch, onTextSearch, menuItems }) {
  const vaultChanged = (change) => {
    if (onVaultChange) onVaultChange(change);
  };
  let root = null;
  const children = new Map(); // folderId -> entries[]
  const expanded = new Set();
  const loading = new Set();
  let activeFileId = null;
  let targetFolderId = null;

  async function loadFolder(id, force = false) {
    if (!force && children.has(id)) return;
    if (loading.has(id)) return;
    loading.add(id);
    try {
      const list = await drive.listChildren(id);
      list.forEach((e) => {
        if (!e.duplicate && !e.broken) meta.put(e);
      });
      children.set(id, list);
    } catch (e) {
      toast(`読み込みに失敗しました: ${e.message}`, { error: true });
      if (!children.has(id)) children.set(id, []);
    } finally {
      loading.delete(id);
    }
  }

  function render() {
    treeEl.replaceChildren();
    if (!root) return;
    const rootRow = h('div', 'tree-row folder root');
    if (targetFolderId === root.id) rootRow.classList.add('selected');
    rootRow.append(h('span', 'tree-icon', '📁'), h('span', 'tree-name', root.name));
    rootRow.addEventListener('click', () => {
      targetFolderId = root.id;
      render();
    });
    treeEl.appendChild(rootRow);
    treeEl.appendChild(renderList(root.id, 0));
  }

  /** open は、いま描いている枝のフォルダの id（ショートカットが親を指していても無限に描かないため） */
  function renderList(folderId, depth, open = new Set([folderId])) {
    const ul = h('ul', 'tree-list');
    const list = children.get(folderId);
    if (!list) {
      ul.appendChild(h('li', 'tree-loading', '読み込み中…'));
      return ul;
    }
    const visible = list.filter(isVisibleEntry);
    if (!visible.length && depth === 0) ul.appendChild(h('li', 'tree-loading', 'ノートがありません'));
    for (const entry of visible) {
      const isFolder = entry.mimeType === FOLDER_MIME;
      const loop = isFolder && open.has(entry.id);
      const li = h('li', 'tree-item');
      const row = h('div', 'tree-row');
      row.style.paddingLeft = `${8 + (depth + 1) * 14}px`;
      if (isFolder) {
        row.classList.add('folder');
        if (entry.id === targetFolderId) row.classList.add('selected');
        row.append(
          h('span', 'tree-caret', expanded.has(entry.id) && !loop ? '▾' : '▸'),
          h('span', 'tree-icon', '📁'),
        );
      } else {
        row.classList.add('file');
        if (entry.id === activeFileId) row.classList.add('active');
        row.append(h('span', 'tree-caret', ''), h('span', 'tree-icon', '📄'));
      }
      row.appendChild(h('span', 'tree-name', isFolder ? entry.name : entry.name.replace(/\.md$/i, '')));
      if (entry.shortcutId || entry.broken) {
        const mark = h('span', 'tree-link', entry.broken ? '（リンク切れ）' : '↗');
        mark.title = entry.broken ? 'リンク先が見つかりません' : 'ショートカット（元のファイルは別の場所にあります）';
        row.appendChild(mark);
      }
      const more = h('button', 'tree-more', '…');
      more.type = 'button';
      more.setAttribute('aria-label', `${entry.name} のメニュー`);
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        openMenu(entry, folderId);
      });
      row.appendChild(more);
      row.addEventListener('click', () => {
        if (entry.broken) toast(`リンク先が見つかりません: ${entry.name}`, { error: true });
        else if (loop) toast('このショートカットは、いま開いているフォルダを指しています');
        else if (isFolder) toggleFolder(entry);
        else onOpen(entry);
      });
      li.appendChild(row);
      if (isFolder && !loop && expanded.has(entry.id)) li.appendChild(renderList(entry.id, depth + 1, new Set([...open, entry.id])));
      ul.appendChild(li);
    }
    return ul;
  }

  async function toggleFolder(entry) {
    targetFolderId = entry.id;
    if (expanded.has(entry.id)) {
      expanded.delete(entry.id);
      render();
      return;
    }
    expanded.add(entry.id);
    render();
    await loadFolder(entry.id);
    render();
  }

  async function openMenu(entry, parentId) {
    let extra = [];
    if (menuItems && !entry.duplicate && !entry.broken) {
      try {
        extra = await menuItems(entry, parentId);
      } catch {
        extra = [];
      }
    }
    const choice = await choiceDialog({
      title: entry.name,
      choices: [
        ...extra.map((x, i) => ({ label: x.label, value: `extra:${i}` })),
        { label: '名前を変更', value: 'rename' },
        { label: entry.shortcutId || entry.broken ? 'ショートカットを削除' : '削除（ゴミ箱へ）', value: 'delete', variant: 'danger' },
      ],
    });
    if (choice === 'rename') await renameEntry(entry, parentId);
    if (choice === 'delete') await deleteEntry(entry, parentId);
    if (choice && choice.startsWith('extra:')) extra[Number(choice.slice(6))].run();
  }

  async function checkDuplicate(parentId, name, isFolder, selfId) {
    const dup = await drive.findChild(parentId, name, { folder: isFolder });
    if (dup && dup.id !== selfId) return `同じ名前の${isFolder ? 'フォルダ' : 'ノート'}があります`;
    return null;
  }

  async function renameEntry(entry, parentId) {
    const isFolder = entry.mimeType === FOLDER_MIME;
    const input = await promptText({
      title: '名前を変更',
      label: isFolder ? 'フォルダ名' : 'ノート名',
      value: isFolder ? entry.name : entry.name.replace(/\.md$/i, ''),
      okLabel: '変更',
      validate: (v) => checkDuplicate(parentId, isFolder ? v : withMd(v), isFolder, entry.id),
    });
    if (!input) return;
    const newName = isFolder ? input : withMd(input);
    if (newName === entry.name) return;
    try {
      // ショートカットは、ショートカット自体の名前だけを変える（元のファイルの名前は変えない。§18）
      const updated = await drive.rename(entry.shortcutId || entry.id, newName);
      meta.invalidate(entry.id);
      const shown = !(entry.shortcutId && entry.duplicate) && !entry.broken;
      if (shown) vaultChanged({ type: 'rename', id: entry.id, name: newName, oldName: entry.name, parentId, isFolder });
      await loadFolder(parentId, true);
      render();
      if (shown) onRenamed({ ...entry, ...updated, id: entry.id, name: newName });
    } catch (e) {
      toast(`名前の変更に失敗しました: ${e.message}`, { error: true });
    }
  }

  async function deleteEntry(entry, parentId) {
    const isFolder = entry.mimeType === FOLDER_MIME;
    const isLink = !!(entry.shortcutId || entry.broken);
    let message = `「${entry.name}」をゴミ箱に移動しますか？${isFolder ? '（中身も一緒に移動します）' : ''}`;
    if (isLink) message = `ショートカット「${entry.name}」を削除しますか？元の${isFolder ? 'フォルダ' : 'ファイル'}は残ります。`;
    else {
      try {
        const chain = await meta.chain(parentId, root.id);
        if (chain && chain.some((f) => f.shortcutId)) message += '\nショートカット先のフォルダにある元のファイルが削除されます。';
      } catch {
        /* 場所が確かめられなくても、通常の確認は出す */
      }
    }
    const ok = await confirmDialog({
      title: '削除の確認',
      message,
      okLabel: '削除',
      danger: true,
    });
    if (!ok) return;
    try {
      await drive.trash(entry.shortcutId || entry.id);
      if (entry.broken || (entry.shortcutId && entry.duplicate)) {
        // 同じものがほかの場所にも見えている（またはリンク切れ）。この行だけを消す
        await loadFolder(parentId, true);
        render();
        toast('ショートカットを削除しました');
        return;
      }
      children.delete(entry.id);
      expanded.delete(entry.id);
      meta.invalidate(entry.id);
      vaultChanged({ type: 'remove', id: entry.id, name: entry.name, parentId, isFolder });
      if (targetFolderId === entry.id) targetFolderId = root.id;
      await loadFolder(parentId, true);
      render();
      onDeleted(entry);
      toast(isLink ? 'ショートカットを削除しました' : 'ゴミ箱に移動しました');
    } catch (e) {
      toast(`削除に失敗しました: ${e.message}`, { error: true });
    }
  }

  const withMd = (n) => (/\.md$/i.test(n) ? n : `${n}.md`);

  function currentTarget() {
    return targetFolderId || (root && root.id);
  }

  async function newNote() {
    if (!root) return;
    const parentId = currentTarget();
    const input = await promptText({
      title: '新規ノート',
      label: 'ノート名',
      okLabel: '作成',
      validate: (v) => checkDuplicate(parentId, withMd(v), false),
    });
    if (!input) return;
    try {
      const created = await drive.createText(parentId, withMd(input), '');
      meta.put(created);
      vaultChanged({ type: 'add', file: created });
      await reveal(parentId);
      onOpen(created);
    } catch (e) {
      toast(`作成に失敗しました: ${e.message}`, { error: true });
    }
  }

  async function newFolder() {
    if (!root) return;
    const parentId = currentTarget();
    const input = await promptText({
      title: '新規フォルダ',
      label: 'フォルダ名',
      okLabel: '作成',
      validate: (v) => checkDuplicate(parentId, v, true),
    });
    if (!input) return;
    try {
      const created = await drive.createFolder(parentId, input);
      meta.put(created);
      vaultChanged({ type: 'add', file: created });
      expanded.add(created.id);
      children.set(created.id, []);
      targetFolderId = created.id;
      await reveal(parentId);
    } catch (e) {
      toast(`作成に失敗しました: ${e.message}`, { error: true });
    }
  }

  /** folderId を再読み込みし、ルートからそこまでを開いた状態で描画する */
  async function reveal(folderId) {
    const chain = await meta.chain(folderId, root.id);
    if (chain) chain.forEach((f) => expanded.add(f.id));
    await loadFolder(folderId, true);
    render();
  }

  async function reload() {
    if (!root) return;
    meta.clear();
    vaultChanged({ type: 'reload' });
    const ids = [root.id, ...expanded];
    children.clear();
    treeEl.classList.add('busy');
    buttons.reload.disabled = true;
    try {
      await Promise.all(ids.map((id) => loadFolder(id, true)));
    } finally {
      treeEl.classList.remove('busy');
      buttons.reload.disabled = false;
    }
    render();
    toast('再読み込みしました', { duration: 1500 });
  }

  // ---- 検索 ----
  async function runSearch(text) {
    resultsEl.hidden = false;
    browseEl.hidden = true;
    resultsEl.replaceChildren(h('p', 'tree-loading', '検索中…'));
    try {
      const found = (await drive.search(text)).filter(isVisibleEntry);
      const rows = [];
      await Promise.all(
        found.map(async (f) => {
          try {
            const chain = await meta.chain(f.parents && f.parents[0], root.id);
            if (chain) rows.push({ entry: f, path: chain.map((c) => c.name).join(' / ') });
          } catch {
            /* 親が取れないものは除外 */
          }
        }),
      );
      rows.sort((a, b) => a.entry.name.localeCompare(b.entry.name, 'ja', { numeric: true }));
      resultsEl.replaceChildren();
      if (!rows.length) {
        resultsEl.appendChild(h('p', 'tree-loading', '見つかりませんでした'));
        return;
      }
      for (const { entry, path } of rows) {
        const b = h('button', 'result');
        b.type = 'button';
        b.append(h('span', 'result-name', entry.name.replace(/\.md$/i, '')), h('span', 'result-path', path || root.name));
        b.addEventListener('click', () => onOpen(entry));
        resultsEl.appendChild(b);
      }
    } catch (e) {
      resultsEl.replaceChildren(h('p', 'tree-loading', `検索に失敗しました: ${e.message}`));
    }
  }

  function clearSearch() {
    resultsEl.hidden = true;
    browseEl.hidden = false;
    resultsEl.replaceChildren();
  }

  searchEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    const q = searchEl.value.trim();
    const tag = onTagSearch ? parseTagQuery(q) : null;
    if (tag) {
      clearSearch();
      onTagSearch(tag);
    } else if (q) {
      if (onTextSearch) onTextSearch();
      runSearch(q);
    } else clearSearch();
  });
  searchEl.addEventListener('input', () => {
    if (!searchEl.value.trim()) clearSearch();
  });
  buttons.newNote.addEventListener('click', newNote);
  buttons.newFolder.addEventListener('click', newFolder);
  buttons.reload.addEventListener('click', reload);

  return {
    async setRoot(r) {
      root = r;
      children.clear();
      expanded.clear();
      targetFolderId = r.id;
      activeFileId = null;
      searchEl.value = '';
      clearSearch();
      render();
      await loadFolder(r.id, true);
      render();
    },
    /** 開いているノートを強調し、そのフォルダまで展開する。作成先もそのフォルダにする */
    async setActive(fileId, parentId) {
      activeFileId = fileId;
      if (!root) return;
      if (parentId) {
        try {
          const chain = await meta.chain(parentId, root.id);
          if (chain) {
            targetFolderId = parentId; // vault の外のノート（§19）のときは、作成先を変えない
            for (const f of chain) {
              expanded.add(f.id);
              await loadFolder(f.id);
            }
          }
        } catch {
          /* 展開できなくても強調だけはする */
        }
      }
      render();
    },
    /** 指定フォルダの内容を読み直す（外部で作った別ファイルの反映など） */
    async refreshFolder(folderId) {
      if (children.has(folderId) || folderId === (root && root.id)) {
        await loadFolder(folderId, true);
        render();
      }
    },
    reload,
    newNote,
    newFolder,
  };
}
