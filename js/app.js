// 起動・画面全体の状態管理・イベント。
import { isClientIdSet, isDemo, storage } from './config.js';
import * as auth from './auth.js';
import { applyTheme, themeRecord } from './theme.js';
import { createMetaCache, createTree } from './tree.js';
import { createEditor } from './editor.js';
import { createPreview } from './preview.js';
import { createImageInserter } from './images.js';
import { createVaultIndex, readVaultAppConfig } from './vault-index.js';
import { createOutsideLookup } from './outside.js';
import { withShortcuts } from './shortcuts.js';
import { emptyTabs, restoreTabs, openTab, closeTab, renameTab, createTabBar } from './tabs.js';
import { createCompletion, linkSource, tagSource } from './link-completion.js';
import { createTagIndex } from './tag-index.js';
import { createTagPanel } from './tag-panel.js';
import { createPins } from './pins.js';
import { createPinPanel } from './pin-panel.js';
import { attachmentPlan, findHeadingLine } from './links.js';
import { toggleTaskOnLine, FOLDER_MIME } from './md-utils.js';
import { pdfTitle, waitForImages, printPage } from './print.js';
import { buildExportHtml } from './export-html.js';
import { convertHtmlToPdf, cleanupTempDocs, needsDrivePdf, isTouchDevice, sharePdf } from './pdf-drive.js';
import { promptText, choiceDialog, pickFolderDialog, formDialog, themeDialog, toast, hideToast } from './ui.js';
import { DAILY_DEFAULTS, resolveDailySettings, readVaultDailyConfig, ensureDailyNote } from './daily.js';

const $ = (id) => document.getElementById(id);
const demo = isDemo();
applyTheme(storage.get('theme')); // §5.7

const el = {
  banner: $('banner'),
  bannerText: $('banner-text'),
  bannerBtn: $('banner-btn'),
  screen: $('screen'),
  screenTitle: $('screen-title'),
  screenMessage: $('screen-message'),
  screenActions: $('screen-actions'),
  app: $('app'),
  main: $('main'),
  docName: $('doc-name'),
  status: $('save-status'),
  btnMode: $('btn-mode'),
  btnSplit: $('btn-split'),
  btnPdf: $('btn-pdf'),
  btnDrawer: $('btn-drawer'),
  scrim: $('scrim'),
  preview: $('preview'),
  textarea: $('editor'),
};

// ---------- 全画面メッセージ / バナー ----------
function showScreen({ title, message, actions = [] }) {
  el.app.hidden = true;
  el.screen.hidden = false;
  el.screenTitle.textContent = title;
  el.screenMessage.textContent = message;
  el.screenActions.replaceChildren();
  for (const a of actions) {
    const node = document.createElement(a.href ? 'a' : 'button');
    node.className = `btn ${a.primary ? 'primary' : ''}`;
    node.textContent = a.label;
    if (a.href) node.href = a.href;
    else {
      node.type = 'button';
      node.addEventListener('click', a.onClick);
    }
    el.screenActions.appendChild(node);
  }
}

function showBanner(text, buttonLabel, onClick) {
  el.bannerText.textContent = text;
  el.bannerBtn.textContent = buttonLabel;
  el.bannerBtn.onclick = onClick;
  el.banner.hidden = false;
}

// ---------- 起動 ----------
async function boot() {
  let loginError = null;
  if (!demo) {
    const r = auth.handleRedirect();
    if (r.error) loginError = r.error;
    if (!isClientIdSet()) {
      showScreen({
        title: 'Abasidian',
        message: 'docs/SETUP.md の手順で CLIENT_ID を設定してください（js/config.js の CLIENT_ID）。設定前でも、デモモードで機能を試せます。',
        actions: [{ label: 'デモモードを試す', href: `${location.pathname}?demo=1`, primary: true }],
      });
      return;
    }
    if (!auth.getToken()) {
      // 前にログインしていれば、ボタンを押さずに自動ログインを試す（失敗して戻ってきたら下のボタンを出す）
      if (!loginError && !r.silentFailed && auth.canAutoSignIn()) {
        showScreen({ title: 'Abasidian', message: 'ログインしています…', actions: [] });
        auth.signIn({ silent: true });
        return;
      }
      showScreen({
        title: 'Abasidian',
        message: loginError || 'Google ドライブにログインして始めます。',
        actions: [
          { label: 'Google でログイン', onClick: () => auth.signIn(), primary: true },
          { label: 'デモモード', href: `${location.pathname}?demo=1` },
        ],
      });
      return;
    }
  }

  const drive = demo ? await import('./mock-drive.js') : await import('./drive.js');
  if (!demo) {
    drive.setAuthErrorHandler(() => showBanner('再ログインが必要です', 'ログイン', () => auth.signIn()));
  }
  await startMain(drive);
}

async function startMain(rawDrive) {
  el.screen.hidden = true;
  el.app.hidden = false;
  $('demo-badge').hidden = !demo;

  // §18 ドライブのショートカットを、リンク先のノート / フォルダとして見せる。フォルダ選択だけは rawDrive を使う
  const drive = withShortcuts(rawDrive, { onPlaceChange: (id) => meta.invalidate(id) });
  const meta = createMetaCache(drive);
  const vault = createVaultIndex({ drive }); // §12.1 vault 全体の索引（[[リンク]] の解決と補完に使う）
  const outside = createOutsideLookup({ drive }); // §13 vault の外にあるファイルの検索（セッション中キャッシュ。「更新」で捨てる）
  const tagIndex = createTagIndex({ drive, vault, store: storage }); // §15.2 全ノートのタグ（差分だけ読む）
  // §16 ピン留め（.obsidian/bookmarks.json）
  const pins = createPins({ drive, onError: (e) => toast(`ピン留めを保存できませんでした: ${e.message}`, { error: true }) });
  let root = null;
  let mode = 'edit';
  let previewTimer = null;

  /** ルートからのフォルダの列。vault の外（親をたどれない共有ファイルも含む）なら null（§19） */
  const chainOrNull = (folderId) => (folderId ? meta.chain(folderId, root.id).catch(() => null) : Promise.resolve(null));

  // ---- プレビュー ----
  const previewContext = async () => {
    const d = editor.getDoc();
    if (!d || !root) throw new Error('ノートが開かれていません');
    const chain = await chainOrNull(d.parentId);
    const names = chain ? chain.map((c) => c.name) : [];
    // ショートカットで見えているノートの相対リンク・画像は、元のファイルのあるフォルダから探す（§18）
    const baseId = drive.placeOf(d.id) ? await drive.realParentOf(d.id).catch(() => null) : chain ? null : d.parentId;
    return { rootId: root.id, baseId, folderId: d.parentId, names, notePath: [...names, d.name].join('/') };
  };

  function renderNow() {
    clearTimeout(previewTimer);
    if (mode !== 'edit') preview.render(editor.getText());
  }
  function scheduleRender() {
    if (mode === 'edit') return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderNow, 200);
  }

  const preview = createPreview({
    el: el.preview,
    drive,
    meta,
    vault,
    outside,
    getContext: previewContext,
    onToggleTask(lineIndex, renderedSource) {
      // プレビューを描画したあとに本文が変わっていたら、行番号がずれるので反映しない
      if (editor.getText() !== renderedSource) {
        toast('本文が変更されたため、プレビューを更新しました。もう一度操作してください');
        renderNow();
        return;
      }
      editor.applyText(toggleTaskOnLine(renderedSource, lineIndex));
      renderNow();
    },
    onOpenNote: (entry, opts) => openFile(entry, { ...opts, newTab: true }), // ノート内のリンクは新しいタブで開く（§21）
    onOpenTag: (name) => showTagInSidebar(name),
  });

  // ---- エディタ ----
  let images = null;
  let completion = null;
  const editor = createEditor({
    textarea: el.textarea,
    statusEl: el.status,
    toolbarEl: $('toolbar'),
    fileInput: $('image-input'),
    drive,
    onToggleMode: () => setMode(mode === 'edit' ? 'preview' : 'edit'),
    onChange() {
      scheduleRender();
      scheduleLiveTags();
    },
    onFolderChanged: (folderId) => tree.refreshFolder(folderId),
    getImages: () => images,
    getCompletion: () => completion,
    getRootId: () => root.id,
    onDocSwitched: () => afterOpen(),
    onDocClosed: () => {
      storage.remove('lastFileId');
      showDocName(null);
      el.preview.replaceChildren();
      pinPanel.setActive(null);
      updatePinButton();
      dropActiveTab();
    },
  });
  completion = createCompletion({
    textarea: el.textarea,
    sources: [linkSource(vault), tagSource(tagIndex, () => (editor.getDoc() ? editor.getDoc().id : null))],
    replaceRange: editor.api.replaceRange,
  });

  // 開いているノートのタグを編集中の本文から取り直す（§15.2。保存は待たない）
  let liveTagTimer = null;
  function scheduleLiveTags() {
    clearTimeout(liveTagTimer);
    liveTagTimer = setTimeout(() => {
      const d = editor.getDoc();
      // vault の外のノートのタグは一覧に入れない（§19）
      if (d && (!vault.get() || vault.pathOf(d.id))) tagIndex.setLive(d.id, editor.getText());
    }, 1500);
  }

  // .obsidian/app.json（§12.5）。デイリーノートの設定と同じく最初の利用時に1回読み、キャッシュする（ルート変更・更新で捨てる）
  let vaultApp; // undefined: 未読み込み / null: app.json なし
  async function loadVaultApp() {
    if (vaultApp === undefined) vaultApp = await readVaultAppConfig(drive, root.id);
    return vaultApp;
  }
  images = createImageInserter({
    drive,
    api: editor.api,
    getTarget: () => {
      const d = editor.getDoc();
      return d ? { docId: d.id, parentId: d.parentId } : null;
    },
    async getPlan(target) {
      const chain = await chainOrNull(target.parentId);
      const noteFolderSegs = chain ? chain.map((c) => c.name) : [];
      return { rootId: root.id, noteFolderSegs, plan: attachmentPlan(await loadVaultApp(), noteFolderSegs) };
    },
    findFolderId: (segs) => vault.findFolderId(segs),
    onUploaded: (file) => vault.add(file),
  });
  auth.setBeforeSignIn(() => editor.saveDraftNow());
  if (!demo) {
    // スマホでアプリに戻ってきたときにトークンが切れていたら、下書きを保存してから自動ログインする
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !auth.getToken() && auth.canAutoSignIn()) {
        auth.signIn({ silent: true });
      }
    });
  }

  // ---- ツリー ----
  const tree = createTree({
    treeEl: $('tree'),
    resultsEl: $('results'),
    browseEl: $('browse'),
    searchEl: $('search'),
    buttons: { newNote: $('btn-new-note'), newFolder: $('btn-new-folder'), reload: $('btn-reload') },
    drive,
    meta,
    onOpen: (entry) => openFile(entry),
    onTagSearch: (name) => showTagInSidebar(name),
    onTextSearch: () => setSideTab('files'),
    onVaultChange(change) {
      if (change.type === 'add') vault.add(change.file);
      else if (change.type === 'rename') {
        vault.rename(change.id, change.name);
        pinsRenamed(change.parentId, change.oldName, change.name);
      } else if (change.type === 'remove') {
        vault.remove(change.id);
        pinsRemoved(change.parentId, change.name);
      } else if (change.type === 'reload') {
        vaultApp = undefined;
        outside.clear();
        drive.refreshShortcuts();
        vault.rebuild();
        pins.reload();
      }
    },
    async menuItems(entry, parentId) {
      if (entry.mimeType === FOLDER_MIME || !/\.md$/i.test(entry.name)) return [];
      const items = [{ label: '新しいタブで開く', run: () => openFile(entry, { newTab: true }) }];
      const path = pins.getStatus() === 'invalid' ? null : await pathIn(parentId, entry.name);
      if (!path) return items;
      return [...items, { label: pins.isPinned(path) ? 'ピン留めを外す' : 'ピン留め', run: () => togglePin(path) }];
    },
    onRenamed(entry) {
      setTabs(renameTab(tabs, entry.id, entry.name));
      const d = editor.getDoc();
      if (d && entry.id === d.id) {
        editor.setName(entry.name);
        showDocName(entry.name);
      }
    },
    async onDeleted(entry) {
      const d = editor.getDoc();
      if (d && (entry.id === d.id || (await meta.isInside(d.parentId, entry.id)))) {
        await closeDoc();
        dropActiveTab();
      } else setTabs(closeTab(tabs, entry.id));
    },
  });

  // ---- ピン留め（§16） ----
  const pinPanel = createPinPanel({ el: $('pins'), pins, vault, onOpen: (entry, opts) => openFile(entry, opts) });
  const btnPin = $('btn-pin');

  /** ルートからのパス（`フォルダ/ノート.md`）。ルートの外・たどれなければ null */
  async function pathIn(parentId, name) {
    if (!root || !parentId) return null;
    try {
      const chain = await meta.chain(parentId, root.id);
      return chain ? [...chain.map((c) => c.name), name].join('/') : null;
    } catch {
      return null;
    }
  }
  async function pinsRenamed(parentId, oldName, newName) {
    const dir = await pathIn(parentId, '');
    if (dir === null || !oldName) return;
    await pins.renamed(dir + oldName, dir + newName);
  }
  async function pinsRemoved(parentId, name) {
    const path = await pathIn(parentId, name);
    if (path) await pins.removed(path);
  }
  async function togglePin(path) {
    const on = pins.isPinned(path);
    const ok = await (on ? pins.unpin(path) : pins.pin(path));
    if (ok) toast(on ? 'ピン留めを外しました' : 'ピン留めしました', { duration: 1500 });
  }

  /** 上部バーの 📌 を、開いているノートの状態に合わせる */
  let pinButtonSeq = 0;
  async function updatePinButton() {
    const seq = ++pinButtonSeq;
    const d = editor.getDoc();
    const path = d ? await pathIn(d.parentId, d.name) : null;
    if (seq !== pinButtonSeq) return;
    if (d) storage.set('lastFileOutside', path ? null : d.id); // vault の外のノートも、次の起動で開き直せるように（§19）
    const on = pins.isPinned(path);
    btnPin.disabled = !path || pins.getStatus() === 'invalid';
    btnPin.setAttribute('aria-pressed', String(on));
    btnPin.title = on ? 'ピン留めを外す' : 'ピン留め';
    btnPin.setAttribute('aria-label', btnPin.title);
  }
  btnPin.addEventListener('click', async () => {
    const d = editor.getDoc();
    const path = d ? await pathIn(d.parentId, d.name) : null;
    if (path) await togglePin(path);
  });
  pins.onChange(updatePinButton);

  // ---- サイドバーの「ファイル / タグ」（§15.4） ----
  const tagPanel = createTagPanel({
    el: $('tags'),
    tagIndex,
    vault,
    onOpen: (entry) => openFile(entry),
    rootName: () => (root ? root.name : ''),
  });
  const sideTabs = { files: $('tab-files'), tags: $('tab-tags') };
  function setSideTab(name) {
    for (const [k, b] of Object.entries(sideTabs)) {
      b.setAttribute('aria-selected', String(k === name));
      b.classList.toggle('active', k === name);
    }
    $('files-pane').hidden = name !== 'files';
    tagPanel.setVisible(name === 'tags');
  }
  sideTabs.files.addEventListener('click', () => setSideTab('files'));
  sideTabs.tags.addEventListener('click', () => {
    if (sideTabs.tags.classList.contains('active')) tagPanel.reset(); // もう一度押すとタグ一覧の先頭に戻る
    setSideTab('tags');
  });
  setSideTab('files');

  /** タグのノート一覧をサイドバーに出す（iPhone ではドロワーを開く） */
  function showTagInSidebar(name) {
    setSideTab('tags');
    tagPanel.showTag(name);
    setSidebar(true);
  }

  // ---- ノートのタブ（§21） ----
  let tabs = emptyTabs();
  const scrolls = new Map(); // ノートの id -> タブを離れたときのスクロール位置（セッション中だけ）
  const tabBar = createTabBar({
    el: $('note-tabs'),
    onSelect: (id) => selectTab(id),
    onClose: (id) => closeNoteTab(id),
  });
  function setTabs(next) {
    tabs = next;
    storage.set('tabs', tabs.list);
    for (const id of [...scrolls.keys()]) if (!tabs.list.some((t) => t.id === id)) scrolls.delete(id);
    tabBar.render(tabs);
  }
  function selectTab(id) {
    const d = editor.getDoc();
    const t = tabs.list.find((x) => x.id === id);
    if (!t || (d && d.id === id)) return Promise.resolve(false);
    return openFile(t);
  }
  /** 開いているノートのタブは、隣のノートに切り替えられてから（＝保存できてから）閉じる */
  async function closeNoteTab(id) {
    const d = editor.getDoc();
    const next = closeTab(tabs, id);
    if (d && d.id === id && next.activeId) {
      await selectTab(next.activeId);
      const now = editor.getDoc();
      if (now && now.id === id) return; // 保存できず、切り替えをやめた
    }
    setTabs(closeTab(tabs, id));
  }
  /** 開いていたノートが閉じた（削除など）。タブを消し、隣があれば開く */
  function dropActiveTab() {
    setTabs(closeTab(tabs, tabs.activeId));
    const t = tabs.list.find((x) => x.id === tabs.activeId);
    if (t) setTimeout(() => !editor.getDoc() && openFile(t), 0); // エディタの処理が終わってから
  }

  // ---- ノートを開く / 閉じる ----
  function showDocName(name) {
    el.docName.textContent = name ? name.replace(/\.md$/i, '') : 'ノートを選択してください';
  }

  /** ノートが開けた（切り替わった）あとの画面更新 */
  function afterOpen({ newTab = false } = {}) {
    const d = editor.getDoc();
    if (!d) return;
    setTabs(openTab(tabs, d, { newTab }));
    storage.set('lastFileId', d.id);
    showDocName(d.name);
    tree.setActive(d.id, d.parentId);
    tagPanel.setActive(d.id);
    pinPanel.setActive(d.id);
    updatePinButton();
    el.preview.scrollTop = 0;
    renderNow();
    const pos = scrolls.get(d.id); // タブに戻ったときは、離れたときの位置から
    if (pos) {
      el.preview.scrollTop = pos.preview;
      el.textarea.scrollTop = pos.editor;
    }
  }

  /** `[[ノート#見出し]]` で開いたあと、見出しまでスクロール / カーソル移動する（無ければノートの先頭のまま） */
  function jumpToHeading(heading) {
    const line = findHeadingLine(editor.getText(), heading);
    if (line < 0) return;
    if (mode !== 'preview') editor.api.gotoLine(line);
    if (mode !== 'edit') preview.scrollToHeading(heading);
  }

  let openingId = null;
  async function openFile(entry, opts = {}) {
    if (openingId === entry.id) return; // 同じノートを読み込み中のタップは無視
    openingId = entry.id;
    if (!isWide()) setSidebar(false);
    const from = editor.getDoc();
    if (from) scrolls.set(from.id, { preview: el.preview.scrollTop, editor: el.textarea.scrollTop });
    try {
      const opened = await editor.open(entry);
      if (!opened) return; // 取り消された・保留・より新しい open に置き換えられた
      if (!from || from.id !== opened.id) afterOpen({ newTab: !!opts.newTab });
      if (opts && opts.heading) jumpToHeading(opts.heading);
    } catch (e) {
      toast(`ノートを開けませんでした: ${e.message}`, { error: true });
    } finally {
      if (openingId === entry.id) openingId = null;
    }
  }

  async function closeDoc() {
    storage.remove('lastFileId');
    await editor.close();
    showDocName(null);
    el.preview.replaceChildren();
    pinPanel.setActive(null);
    updatePinButton();
  }

  // ---- 名前変更（ヘッダー） ----
  el.docName.addEventListener('click', async () => {
    const d = editor.getDoc();
    if (!d) return;
    const input = await promptText({
      title: '名前を変更',
      label: 'ノート名',
      value: d.name.replace(/\.md$/i, ''),
      okLabel: '変更',
      validate: async (v) => {
        const name = /\.md$/i.test(v) ? v : `${v}.md`;
        const dup = await drive.findChild(d.parentId, name);
        return dup && dup.id !== d.id ? '同じ名前のノートがあります' : null;
      },
    });
    if (!input) return;
    const name = /\.md$/i.test(input) ? input : `${input}.md`;
    if (name === d.name) return;
    try {
      const oldName = d.name;
      const place = drive.placeOf(d.id); // ショートカットなら、ショートカット自体の名前だけを変える
      await drive.rename(place ? place.shortcutId : d.id, name);
      meta.invalidate(d.id);
      vault.rename(d.id, name);
      pinsRenamed(d.parentId, oldName, name);
      editor.setName(name);
      showDocName(name);
      setTabs(renameTab(tabs, d.id, name));
      tree.refreshFolder(d.parentId);
    } catch (e) {
      toast(`名前の変更に失敗しました: ${e.message}`, { error: true });
    }
  });

  // ---- 表示モード ----
  const wideMQ = window.matchMedia('(min-width: 1100px)');
  const desktopMQ = window.matchMedia('(min-width: 768px)');
  const isWide = () => desktopMQ.matches;

  function setMode(next) {
    if (next === 'split' && !wideMQ.matches) next = 'edit';
    mode = next;
    el.main.dataset.mode = mode;
    el.btnMode.textContent = mode === 'preview' ? '編集' : 'プレビュー';
    el.btnSplit.classList.toggle('active', mode === 'split');
    if (mode !== 'edit') renderNow();
  }
  el.btnMode.addEventListener('click', () => setMode(mode === 'preview' ? 'edit' : 'preview'));
  el.btnSplit.addEventListener('click', () => setMode(mode === 'split' ? 'edit' : 'split'));
  wideMQ.addEventListener('change', () => {
    if (!wideMQ.matches && mode === 'split') setMode('edit');
  });

  // Cmd+S / Cmd+E をテキストエリア以外（プレビュー表示中など）でも効かせる
  document.addEventListener('keydown', (e) => {
    if (e.target === el.textarea || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 's') {
      e.preventDefault();
      editor.save();
    } else if (k === 'e') {
      e.preventDefault();
      setMode(mode === 'edit' ? 'preview' : 'edit');
    }
  });

  // ---- サイドバー ----
  function setSidebar(open) {
    el.app.classList.toggle('sidebar-open', open);
  }
  setSidebar(isWide());
  desktopMQ.addEventListener('change', () => setSidebar(isWide()));
  el.btnDrawer.addEventListener('click', () => setSidebar(!el.app.classList.contains('sidebar-open')));
  el.scrim.addEventListener('click', () => setSidebar(false));

  // ---- 設定 ----
  $('btn-settings').addEventListener('click', async () => {
    const choices = [
      { label: 'ルートフォルダを変更', value: 'root' },
      { label: 'デイリーノートの設定', value: 'daily' },
      { label: 'テーマの色', value: 'theme' },
    ];
    choices.push(demo ? { label: 'デモモードを終了', value: 'exit' } : { label: 'ログアウト', value: 'logout', variant: 'danger' });
    const c = await choiceDialog({ title: '設定', choices });
    if (c === 'root') {
      const picked = await pickFolderDialog(rawDrive);
      if (picked) await setRoot(picked);
    } else if (c === 'daily') {
      await editDailySettings();
    } else if (c === 'theme') {
      await themeDialog({
        value: storage.get('theme'),
        onChange(theme) {
          applyTheme(theme);
          if (!storage.set('theme', themeRecord(theme))) toast('テーマの色を保存できませんでした', { error: true });
        },
      });
    } else if (c === 'logout') {
      await editor.flush();
      auth.signOut();
      location.reload();
    } else if (c === 'exit') {
      location.href = location.pathname;
    }
  });

  // ---- デイリーノート（§11） ----
  let vaultDaily = null; // .obsidian/daily-notes.json のキャッシュ（設定変更・ルート変更で捨てる）
  let dailyBusy = false;
  const btnToday = $('btn-today');

  const dailyOverride = () => storage.get('dailySettings', {}) || {};

  async function loadVaultDaily() {
    if (!vaultDaily) vaultDaily = await readVaultDailyConfig(drive, root.id);
    return vaultDaily;
  }

  async function openToday() {
    if (dailyBusy || !root) return;
    dailyBusy = true;
    btnToday.disabled = true;
    try {
      const settings = resolveDailySettings(await loadVaultDaily(), dailyOverride());
      const r = await ensureDailyNote({ drive, rootId: root.id, settings });
      meta.put(r.entry);
      if (r.created) {
        vault.add(r.entry);
        if (r.refresh.length > 1) vault.rebuild(); // フォルダも作られたとき
      }
      for (const id of r.refresh) await tree.refreshFolder(id);
      if (r.templateMissing) toast(`テンプレートが見つかりません: ${r.templateMissing}`, { error: true });
      else if (r.unsupported) toast('テンプレートの一部に対応していない書式がありました');
      await openFile(r.entry);
    } catch (e) {
      toast(`デイリーノートを開けませんでした: ${e.message}`, { error: true });
    } finally {
      dailyBusy = false;
      btnToday.disabled = false;
    }
  }
  btnToday.addEventListener('click', openToday);
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'd') return;
    e.preventDefault();
    openToday();
  });

  // ---- PDF 書き出し（§17。window.print() + 印刷用 CSS。印刷画面で「PDFに保存」を選んでもらう） ----
  let pdfBusy = false;
  async function exportPdf() {
    if (pdfBusy) return;
    const startDoc = editor.getDoc();
    if (!startDoc) {
      toast('ノートを開いてから書き出してください', { error: true });
      return;
    }
    pdfBusy = true;
    el.btnPdf.disabled = true;
    clearTimeout(previewTimer);
    const text = editor.getText();
    // 準備が長引くときだけ知らせる
    const slowTimer = setTimeout(() => toast('PDFを準備しています…'), 500);
    try {
      const changed = () => {
        const d = editor.getDoc();
        return !d || d.id !== startDoc.id || editor.getText() !== text;
      };
      const abort = () => toast('本文が変わったため中止しました。もう一度押してください', { error: true });
      // 編集モードでも描画する（#preview は印刷 CSS で表示される）。画像と [[リンク]] の解決まで待つ
      if (!(await preview.render(text))) return abort();
      const imagesOk = await waitForImages(el.preview);
      if (changed()) return abort();
      if (!imagesOk) toast('読み込めていない画像があります');
      clearTimeout(slowTimer);
      // iOS のホーム画面アプリは印刷画面が開かないため、Drive で PDF にする（§17.5）
      if (needsDrivePdf()) return await exportPdfViaDrive(startDoc);
      // 準備に時間がかかるとユーザー操作の有効期間が切れ、Safari が自動印刷とみなしてブロックしうる。もう一度押してもらう
      if (navigator.userActivation && !navigator.userActivation.isActive) {
        const pick = await choiceDialog({
          title: 'PDFの準備ができました',
          message: '印刷画面で「PDFに保存」を選んでください。',
          choices: [{ label: '印刷画面を開く', value: 'print', variant: 'primary' }],
        });
        if (pick !== 'print') return;
      }
      const opened = await printPage(pdfTitle(startDoc.name));
      if (!opened) {
        // タッチ端末は印刷画面が開かないことがあるので Drive 方式に切り替える。それ以外は再試行してもらう
        if (isTouchDevice()) return await exportPdfViaDrive(startDoc);
        toast('印刷画面を開けませんでした。もう一度試してください', { error: true });
      }
    } catch (e) {
      const big = /exportSizeLimitExceeded|too large/i.test(String(e.message));
      toast(big ? 'PDFが大きすぎます（上限10MB）。画像を減らして試してください' : `PDFを書き出せませんでした: ${e.message}`, { error: true });
    } finally {
      clearTimeout(slowTimer);
      pdfBusy = false;
      el.btnPdf.disabled = false;
    }
  }
  /**
   * Drive 方式（§17.5）：プレビューの HTML → 一時の Google ドキュメント → PDF → 一時ファイルを削除 → 共有シート。
   * 変換中に本文やノートが変わっても、開始時の内容の PDF として続ける。エラーは呼び出し元（exportPdf）が表示する
   */
  async function exportPdfViaDrive(startDoc) {
    toast('PDFを作っています…', { duration: 60000 });
    let result;
    try {
      const name = pdfTitle(startDoc.name);
      const html = await buildExportHtml(el.preview, name);
      result = await convertHtmlToPdf({ drive, storage, title: name, html });
    } catch (e) {
      hideToast();
      throw e;
    }
    hideToast();
    const file = new File([result.blob], `${pdfTitle(startDoc.name)}.pdf`, { type: 'application/pdf' });
    const pick = await choiceDialog({
      title: 'PDFができました',
      choices: [{ label: '共有・保存する', value: 'share', variant: 'primary' }],
    });
    if (pick === 'share') {
      try {
        const r = await sharePdf(file);
        if (r === 'unsupported') {
          const url = URL.createObjectURL(file);
          const a = document.createElement('a');
          a.href = url;
          a.download = file.name;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        }
      } catch (e) {
        toast(`共有できませんでした: ${e.message}`, { error: true });
      }
    }
    if (!result.cleaned) toast('ドライブに一時ファイルが残っています。次に起動したときに削除します', { duration: 6000 });
  }
  el.btnPdf.addEventListener('click', exportPdf);
  // Cmd/Ctrl+P はノートが開いているときだけ奪う（textarea にフォーカスがあっても効く）。開いていなければブラウザの印刷に任せる
  document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'p') return;
    if (!editor.getDoc()) return;
    e.preventDefault();
    exportPdf();
  });

  async function editDailySettings() {
    const vault = await loadVaultDaily();
    const override = dailyOverride();
    // 上書きが無い項目の初期値は .obsidian/daily-notes.json（無ければ既定値）の値
    const base = {
      folder: (typeof vault.folder === 'string' && vault.folder.trim()) || DAILY_DEFAULTS.folder,
      format: (typeof vault.format === 'string' && vault.format.trim()) || DAILY_DEFAULTS.format,
      template: (typeof vault.template === 'string' && vault.template.trim()) || DAILY_DEFAULTS.template,
    };
    const cur = (k) => (typeof override[k] === 'string' && override[k].trim()) || base[k];
    const r = await formDialog({
      title: 'デイリーノートの設定',
      message: 'ルートフォルダからの相対パスで指定します。空にすると Obsidian の設定（.obsidian/daily-notes.json）か既定値に戻ります。',
      fields: [
        { key: 'folder', label: 'フォルダ', value: cur('folder'), placeholder: base.folder },
        { key: 'format', label: '日付の形式（例: YYYYMMDD、YYYY-MM-DD）', value: cur('format'), placeholder: base.format },
        { key: 'template', label: 'テンプレートのパス（空ならテンプレートなし）', value: cur('template'), placeholder: base.template },
      ],
    });
    if (!r) return;
    const next = {};
    for (const k of ['folder', 'format', 'template']) if (r[k] && r[k] !== base[k]) next[k] = r[k];
    if (Object.keys(next).length) storage.set('dailySettings', next);
    else storage.remove('dailySettings');
    vaultDaily = null;
    toast('デイリーノートの設定を保存しました');
  }

  async function setRoot(picked, { keepNote = false } = {}) {
    root = picked;
    drive.setShortcutRoot(picked.id);
    vaultDaily = null;
    vaultApp = undefined;
    outside.clear();
    vault.start(picked.id);
    tagIndex.start(picked.id);
    tagPanel.reset();
    pins.start(picked.id);
    if (!demo) storage.set('rootFolder', picked);
    meta.clear();
    if (!keepNote) {
      await closeDoc();
      setTabs(emptyTabs());
    }
    await tree.setRoot(picked);
  }

  // ---- 索引の更新（§12.1）：最後に作ってから10分以上経ってフォーカスが戻ったら裏で作り直す ----
  // ピン留めは 1 分以上経っていれば読み直す（ほかの端末での変更の反映。§16.2）
  window.addEventListener('focus', () => {
    vault.refreshIfStale();
    pins.refreshIfStale();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      vault.refreshIfStale();
      pins.refreshIfStale();
    }
  });

  /** 深いフォルダのショートカット先は、索引ができるまでルート配下とわからない。できてから開き直す（§18） */
  async function reopenWhenIndexed(id) {
    const rootAtStart = root;
    const ready = await vault.whenReady();
    if (root !== rootAtStart || editor.getDoc() || openingId) return;
    try {
      const m = await drive.getMetadata(id);
      const chain = await meta.chain(m.parents && m.parents[0], root.id);
      if (editor.getDoc() || openingId) return;
      if (chain) await openFile(m);
      else if (ready) storage.remove('lastFileId');
    } catch {
      /* 開き直せなければ、何も開かないまま */
    }
  }

  // ---- 起動処理: ルートフォルダ ----
  async function chooseRoot() {
    const picked = await pickFolderDialog(rawDrive);
    if (picked) {
      await setRoot(picked);
      return true;
    }
    return false;
  }

  let stored = demo ? null : storage.get('rootFolder');
  if (demo) {
    try {
      const top = await drive.listChildren('root');
      const d = top.find((f) => f.name === 'デモ');
      if (d) stored = { id: d.id, name: d.name };
    } catch {
      /* 下のフォルダ選択に任せる */
    }
  }
  if (stored) {
    await setRoot(stored, { keepNote: true });
  } else if (!(await chooseRoot())) {
    showScreen({
      title: 'ルートフォルダが未設定です',
      message: 'ノートを保存しているフォルダを選んでください。',
      actions: [{ label: 'フォルダを選択', primary: true, onClick: () => location.reload() }],
    });
    return;
  }

  // ---- 最後に開いていたノートを開き直す ----
  const lastId = storage.get('lastFileId');
  setTabs(restoreTabs(storage.get('tabs'), lastId));
  if (lastId && root) {
    try {
      const m = await drive.getMetadata(lastId);
      const outsideNote = storage.get('lastFileOutside') === lastId;
      const chain = await chainOrNull(m.parents && m.parents[0]);
      if (chain || outsideNote) {
        await openFile(m);
        if (!editor.getDoc()) storage.remove('lastFileId'); // ゴミ箱のノートを閉じたときなど
      } else reopenWhenIndexed(lastId);
    } catch {
      storage.remove('lastFileId');
    }
  }

  setMode('edit');
  cleanupTempDocs({ drive, storage }); // §17.5 前回消せなかった PDF 用の一時ファイルを裏で消す
}

boot().catch((e) => {
  console.error(e);
  showScreen({ title: 'エラー', message: `起動に失敗しました: ${e.message}`, actions: [{ label: '再読み込み', onClick: () => location.reload(), primary: true }] });
});
