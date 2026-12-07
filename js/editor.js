// テキストエリア編集・ツールバー・リスト継続・自動保存・競合処理・下書き。
import {
  continueList, toggleTaskAtLine, toTaskLine, toggleBulletLine, toggleHeadingLine,
  indentLine, isListLine, conflictFileName, formatDateTime,
} from './md-utils.js';
import { storage } from './config.js';
import { choiceDialog, toast } from './ui.js';

const AUTOSAVE_MS = 1500;
const DRAFT_MS = 300;
const KEEPALIVE_MAX_BYTES = 60000; // fetch keepalive の本文上限（約64KB）に収める
const STATUS_LABEL = {
  none: '',
  saved: '保存済み',
  saving: '保存中…',
  dirty: '未保存',
  error: '保存エラー',
  conflict: '競合（タップで解決）',
};

/**
 * @param {object} o
 * @param {HTMLTextAreaElement} o.textarea
 * @param {HTMLElement} o.statusEl
 * @param {HTMLElement} o.toolbarEl data-cmd 属性を持つボタン群
 * @param {HTMLInputElement} o.fileInput 画像選択用
 * @param {object} o.drive
 * @param {() => void} o.onToggleMode Cmd+E
 * @param {() => void} o.onChange 本文が変わった（プレビュー更新用）
 * @param {(folderId: string) => void} o.onFolderChanged 競合ファイル作成などでフォルダ内容が変わった
 * @param {() => object} o.getImages 画像挿入オブジェクト（遅延取得）
 * @param {() => ({handleKey: (e: KeyboardEvent) => boolean} | null)} [o.getCompletion] `[[` 補完（遅延取得）。keydown を最初に渡す
 * @param {() => string} o.getRootId ルートフォルダ ID（ゴミ箱のノートを別ファイルに保存するときの退避先）
 * @param {() => void} o.onDocSwitched エディタの内部で別ファイルへ切り替えた（ゴミ箱のノートの保存先など）
 * @param {() => void} o.onDocClosed エディタの内部でノートを閉じた
 */
export function createEditor({
  textarea, statusEl, toolbarEl, fileInput, drive, onToggleMode, onChange, onFolderChanged, getImages, getCompletion,
  getRootId, onDocSwitched, onDocClosed,
}) {
  /** @type {null | {id, name, parentId, baseRev, savedText, dirty, conflict, trashed, remoteRev, trashedPrompt}} */
  let doc = null;
  let autosaveTimer = null;
  let draftTimer = null;
  let savePromise = null;
  let retryTimer = null;
  let conflictPromise = null;
  let status = 'none';
  let lockCount = 0; // > 0 の間、テキストエリアは readOnly（await 中の入力を失わないため）
  let openGen = 0; // open() の世代。最新の呼び出しだけが結果を反映できる
  const uploads = new Map(); // docId -> Set<Promise>（進行中の画像アップロード）

  function setStatus(s) {
    status = s;
    statusEl.textContent = STATUS_LABEL[s] || '';
    statusEl.dataset.status = s;
    statusEl.classList.toggle('clickable', s === 'conflict');
  }

  function applyReadOnly() {
    textarea.readOnly = lockCount > 0 || !doc;
  }
  /** fn の実行中、テキストエリアを readOnly にする（終わったら必ず戻す） */
  async function withLock(fn) {
    lockCount++;
    applyReadOnly();
    try {
      return await fn();
    } finally {
      lockCount--;
      applyReadOnly();
    }
  }

  const clearTimers = () => {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    clearTimeout(draftTimer);
  };

  // ---------- 下書き ----------
  function saveDraftNow() {
    clearTimeout(draftTimer);
    if (!doc) return;
    if (doc.dirty) {
      storage.set(`draft:${doc.id}`, { text: textarea.value, baseRev: doc.baseRev, savedAt: Date.now() });
    }
  }
  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, DRAFT_MS);
  }

  // ---------- 画像アップロードの追跡 ----------
  function trackUpload(docId, promise) {
    let set = uploads.get(docId);
    if (!set) {
      set = new Set();
      uploads.set(docId, set);
    }
    const p = Promise.resolve(promise).catch(() => {});
    set.add(p);
    p.then(() => {
      set.delete(p);
      if (!set.size) uploads.delete(docId);
    });
  }
  async function waitUploads(docId) {
    const set = uploads.get(docId);
    if (!set || !set.size) return;
    toast('画像のアップロードを待っています…');
    await Promise.all([...set]);
  }

  // ---------- 保存 ----------
  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => save().catch(() => {}), AUTOSAVE_MS);
  }

  /** 保存（直列化。保存中の入力は完了後にもう一度保存する）。'saved' | 'clean' | 'error' | 'conflict' | 'trashed' */
  function save(opts) {
    if (!savePromise) {
      savePromise = runSave(opts).finally(() => {
        savePromise = null;
      });
    }
    return savePromise;
  }

  const byteLength = (s) => new TextEncoder().encode(s).length;

  async function runSave({ keepalive = false } = {}) {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    let wrote = false;
    while (doc && doc.dirty && !doc.conflict && !doc.trashed) {
      const d = doc;
      const text = textarea.value;
      setStatus('saving');
      try {
        const current = await drive.getMetadata(d.id);
        if (doc !== d) return 'clean';
        if (current.trashed) {
          await handleTrashed(d);
          return 'trashed';
        }
        if (current.headRevisionId !== d.baseRev) {
          // 改名などではなく本文が変わっている。内容が同じなら黙って基準を取り込む（自分の保存の応答が失われた場合など）
          const r = await reconcile(d);
          if (doc !== d) return 'clean';
          if (r === 'trashed') return 'trashed';
          if (r === 'same') {
            wrote = true;
            continue;
          }
          d.conflict = true;
          setStatus('conflict');
          saveDraftNow();
          await resolveConflict({ checked: true });
          return doc === d && d.conflict ? 'conflict' : 'saved';
        }
        const useKeepalive = keepalive && byteLength(text) < KEEPALIVE_MAX_BYTES;
        const res = await drive.updateText(d.id, text, useKeepalive ? { keepalive: true } : undefined);
        d.baseRev = res.headRevisionId;
        d.savedText = text;
        wrote = true;
        if (doc === d && textarea.value === text) {
          d.dirty = false;
          storage.remove(`draft:${d.id}`);
          setStatus('saved');
        }
      } catch (e) {
        setStatus('error');
        saveDraftNow();
        if (e.status !== 401) toast(`保存に失敗しました: ${e.message}`, { error: true });
        retryTimer = setTimeout(() => save().catch(() => {}), 15000);
        return 'error';
      }
    }
    return wrote ? 'saved' : 'clean';
  }

  /**
   * Drive 側の最新内容を（メタデータ→本文→メタデータで）安定して取得し、ローカルと比べる。
   * 'same': 本文が同じ → 基準リビジョンを取り込んで保存済みにした / 'differs': 本文が違う / 'trashed' / 'gone'
   */
  async function reconcile(d) {
    for (let i = 0; i < 3; i++) {
      const m1 = await drive.getMetadata(d.id);
      if (doc !== d) return 'gone';
      if (m1.trashed) {
        await handleTrashed(d);
        return 'trashed';
      }
      const text = await drive.readText(d.id);
      const m2 = await drive.getMetadata(d.id);
      if (doc !== d) return 'gone';
      if (m2.headRevisionId !== m1.headRevisionId) continue; // 読んでいる間に更新された。やり直す
      if (text === textarea.value) {
        d.baseRev = m2.headRevisionId;
        d.savedText = text;
        d.conflict = false;
        d.dirty = false;
        d.remoteRev = null;
        storage.remove(`draft:${d.id}`);
        setStatus('saved');
        return 'same';
      }
      d.remoteRev = m2.headRevisionId;
      return 'differs';
    }
    d.remoteRev = null;
    return 'differs';
  }

  // ---------- ゴミ箱のノート ----------
  function askTrashed(name) {
    return choiceDialog({
      title: 'このノートは Drive のゴミ箱にあります',
      message: `「${name}」は Drive のゴミ箱に移動されています。ゴミ箱のファイルには書き込みません。内容は別ファイルとして保存できます。`,
      choices: [{ label: '別ファイルとして保存', value: 'copy' }],
      cancelLabel: '閉じる',
      dismissable: false,
    });
  }

  /** 別ファイルの保存先フォルダ（元のフォルダが無ければルート） */
  async function pickParent(parentId) {
    if (parentId) {
      try {
        const m = await drive.getMetadata(parentId);
        if (!m.trashed) return parentId;
      } catch {
        /* 元のフォルダが無い → ルートへ */
      }
    }
    if (getRootId) return getRootId();
    return (await drive.getRootFolder()).id;
  }

  async function createCopy(parentId, name, text) {
    const parent = await pickParent(parentId);
    let finalName = name;
    if (await drive.findChild(parent, finalName)) finalName = conflictFileName(name, new Date());
    const created = await drive.createText(parent, finalName, text);
    return { created, parent };
  }

  /** 開いているノートがゴミ箱にあるとき。自動保存を止めて、別ファイル保存か閉じるかを選ばせる */
  function handleTrashed(d) {
    if (d.trashedPrompt) return d.trashedPrompt;
    d.trashed = true;
    clearTimers();
    d.trashedPrompt = (async () => {
      saveDraftNow();
      for (;;) {
        const choice = await askTrashed(d.name);
        if (doc !== d) return;
        if (choice === 'copy') {
          try {
            const text = textarea.value;
            await withLock(async () => {
              const { created, parent } = await createCopy(d.parentId, d.name, text);
              storage.remove(`draft:${d.id}`);
              doc = {
                id: created.id, name: created.name, parentId: parent, baseRev: created.headRevisionId,
                savedText: text, dirty: false, conflict: false, trashed: false, remoteRev: null, trashedPrompt: null,
              };
              if (textarea.value !== text) {
                doc.dirty = true;
                setStatus('dirty');
                scheduleAutosave();
              } else {
                setStatus('saved');
              }
              toast(`別ファイルとして保存しました: ${created.name}`);
              if (onFolderChanged) onFolderChanged(parent);
            });
            if (onDocSwitched) onDocSwitched();
            return;
          } catch (e) {
            toast(`別ファイルとして保存できませんでした: ${e.message}`, { error: true });
            continue;
          }
        }
        // 閉じる: 下書きは localStorage に残す
        saveDraftNow();
        clearTimers();
        doc = null;
        textarea.value = '';
        applyReadOnly();
        setStatus('none');
        if (onChange) onChange();
        if (onDocClosed) onDocClosed();
        return;
      }
    })();
    return d.trashedPrompt;
  }

  // ---------- 競合 ----------
  /**
   * 競合モーダル（§6.2 の3択＋あとで決める）。'resolved' | 'later'
   * checked: すでに reconcile 済み（Drive 側と本文が違うことを確認済み）
   */
  function resolveConflict(opts) {
    if (!conflictPromise) {
      conflictPromise = doResolveConflict(opts).finally(() => {
        conflictPromise = null;
      });
    }
    return conflictPromise;
  }

  async function doResolveConflict({ checked = false } = {}) {
    const d = doc;
    if (!d || !d.conflict || d.trashed) return 'resolved';
    if (!checked) {
      // モーダルの前に必ず Drive の本文を確認する。同じ内容なら黙って解決する
      try {
        const r = await withLock(() => reconcile(d));
        if (r === 'same') return 'resolved';
        if (r !== 'differs') return 'later';
      } catch (e) {
        toast(`Drive の内容を確認できませんでした: ${e.message}`, { error: true });
        return 'later';
      }
    }
    if (doc !== d) return 'later';
    const choice = await choiceDialog({
      title: '競合が見つかりました',
      message: `「${d.name}」は、開いた後に別の場所で変更されました。どうしますか？`,
      choices: [
        { label: '自分の内容を別ファイルとして保存', value: 'copy' },
        { label: 'Drive の内容を読み込む（自分の変更を破棄）', value: 'theirs' },
        { label: '自分の内容で上書き', value: 'mine', variant: 'danger' },
      ],
      cancelLabel: 'あとで決める',
      dismissable: false,
    });
    if (doc !== d || !choice) return 'later';
    const sent = textarea.value;
    let again = false;
    try {
      await withLock(async () => {
        if (choice === 'theirs') {
          const r = await loadRemote(d, sent);
          if (r === 'loaded') toast('Drive の内容を読み込みました');
        } else if (choice === 'mine') {
          const m = await drive.getMetadata(d.id);
          if (m.trashed) {
            await handleTrashed(d);
            return;
          }
          if (d.remoteRev && m.headRevisionId !== d.remoteRev) {
            // 確認してから、さらに Drive 側が更新された。もう一度確認からやり直す
            again = true;
            return;
          }
          const res = await drive.updateText(d.id, sent);
          d.baseRev = res.headRevisionId;
          d.savedText = sent;
          d.conflict = false;
          d.remoteRev = null;
          if (doc === d && textarea.value === sent) {
            d.dirty = false;
            storage.remove(`draft:${d.id}`);
            setStatus('saved');
          } else {
            // 送っている間に本文が変わった。下書きは残して、あらためて保存する
            d.dirty = true;
            setStatus('dirty');
            saveDraftNow();
            scheduleAutosave();
          }
          toast('自分の内容で上書きしました');
        } else if (choice === 'copy') {
          const name = conflictFileName(d.name, new Date());
          await drive.createText(d.parentId || getRootId(), name, sent);
          await loadRemote(d, sent);
          if (onFolderChanged) onFolderChanged(d.parentId);
          toast(`別ファイルに保存しました: ${name}`);
        }
      });
    } catch (e) {
      if (doc === d) setStatus('conflict');
      toast(`競合の解決に失敗しました: ${e.message}`, { error: true });
      return 'later';
    }
    if (again) {
      toast('Drive 側がさらに更新されました。内容を確認し直します', { error: true });
      return doResolveConflict({ checked: false });
    }
    return doc === d && d.conflict ? 'later' : 'resolved';
  }

  /**
   * Drive の最新内容を読み込んで画面に反映する（未保存の変更は破棄）。
   * expected: これを読み込む前の本文。待っている間に本文が変わっていたら上書きせず競合として扱う。
   * @returns {Promise<'loaded' | 'same' | 'aborted' | 'trashed'>}
   */
  async function loadRemote(d, expected = textarea.value) {
    return withLock(async () => {
      const meta = await drive.getMetadata(d.id);
      if (doc !== d) return 'aborted';
      if (meta.trashed) {
        await handleTrashed(d);
        return 'trashed';
      }
      const text = await drive.readText(d.id);
      if (doc !== d) return 'aborted';
      if (textarea.value !== expected) {
        // 待っている間に入力（や画像挿入）があった。上書きしない
        d.dirty = true;
        d.conflict = true;
        setStatus('conflict');
        saveDraftNow();
        setTimeout(() => resolveConflict().catch(() => {}), 0);
        return 'aborted';
      }
      const changed = text !== textarea.value;
      d.baseRev = meta.headRevisionId;
      d.savedText = text;
      d.dirty = false;
      d.conflict = false;
      d.remoteRev = null;
      storage.remove(`draft:${d.id}`);
      if (changed) setText(text);
      setStatus('saved');
      return changed ? 'loaded' : 'same';
    });
  }

  function setText(text) {
    const pos = Math.min(textarea.selectionStart, text.length);
    textarea.value = text;
    try {
      textarea.setSelectionRange(pos, pos);
    } catch {
      /* 無視 */
    }
    if (onChange) onChange();
  }

  // ---------- 開く / 外部変更 ----------
  const docInfo = () => (doc ? { id: doc.id, name: doc.name, parentId: doc.parentId } : null);

  /** 端末の下書きが、Drive 側の変更より古いとき。3択のうち必ずひとつを選ばせる */
  async function resolveStaleDraft(d, draft) {
    for (;;) {
      const choice = await choiceDialog({
        title: '未保存の下書きがあります',
        message: `端末に未保存の下書きがあります（${formatDateTime(draft.savedAt)}）。そのあと Drive 側も変更されています。`,
        choices: [
          { label: '下書きを別ファイルとして保存', value: 'copy' },
          { label: 'Drive の内容を使う（下書きを破棄）', value: 'theirs' },
          { label: '下書きで上書き', value: 'mine', variant: 'danger' },
        ],
        cancelLabel: null,
        dismissable: false,
      });
      if (doc !== d) return;
      if (choice === 'copy') {
        try {
          const name = conflictFileName(d.name, new Date());
          await drive.createText(d.parentId || getRootId(), name, draft.text);
          storage.remove(`draft:${d.id}`);
          if (onFolderChanged) onFolderChanged(d.parentId);
          toast(`下書きを別ファイルとして保存しました: ${name}`);
          return;
        } catch (e) {
          toast(`別ファイルとして保存できませんでした: ${e.message}`, { error: true });
          continue;
        }
      }
      if (choice === 'theirs') {
        storage.remove(`draft:${d.id}`);
        return;
      }
      // mine: 下書きを本文にして、Drive の現在の内容を基準に保存する
      textarea.value = draft.text;
      d.dirty = true;
      saveDraftNow();
      setStatus('dirty');
      scheduleAutosave();
      return;
    }
  }

  /**
   * ノートを開く。最新の呼び出しだけが結果を反映する（古い呼び出しは何も触らず null を返す）。
   * 切り替えられなかった（キャンセル・競合の保留・ゴミ箱を閉じた）ときも null。
   */
  async function open(file) {
    if (doc && doc.id === file.id && !doc.trashed) {
      openGen++; // 進行中の別ノートの open を取り消す
      return docInfo();
    }
    const gen = ++openGen;
    const prev = doc;
    if (prev) {
      saveDraftNow();
      await waitUploads(prev.id);
      if (gen !== openGen) return null;
      for (let i = 0; i < 5 && doc === prev; i++) {
        const r = await flush();
        if (gen !== openGen) return null;
        if (r === 'conflict') return null; // 解決を保留した → 切り替えない
        if (r === 'error') {
          const c = await choiceDialog({
            title: '保存できていない変更があります（下書きは端末に残っています）',
            choices: [{ label: 'このまま移動', value: 'go', variant: 'danger' }],
            cancelLabel: 'キャンセル',
            dismissable: false,
          });
          if (gen !== openGen) return null;
          if (c !== 'go') return null; // 残る → 再試行タイマーはそのまま
          clearTimeout(retryTimer);
          break;
        }
        if (!doc || !doc.dirty) break;
      }
      if (gen !== openGen) return null;
    }

    lockCount++; // ここまで同期。以降は await の間もテキストエリアは変更されない
    applyReadOnly();
    let redirect = null;
    try {
      const meta = await drive.getMetadata(file.id);
      const parentId = (meta.parents && meta.parents[0]) || file.parents?.[0] || null;
      const text = await drive.readText(file.id);
      if (gen !== openGen) return null;

      if (meta.trashed) {
        const draft = storage.get(`draft:${file.id}`);
        const content = draft && typeof draft.text === 'string' ? draft.text : text;
        const choice = await askTrashed(meta.name);
        if (gen !== openGen) return null;
        if (choice !== 'copy') return null; // 下書きは残す
        try {
          const { created, parent } = await createCopy(parentId, meta.name, content);
          storage.remove(`draft:${file.id}`);
          if (onFolderChanged) onFolderChanged(parent);
          toast(`別ファイルとして保存しました: ${created.name}`);
          redirect = created;
        } catch (e) {
          toast(`別ファイルとして保存できませんでした: ${e.message}`, { error: true });
        }
        return null;
      }

      // ここから先は await しない（コミット）
      if (doc && doc.dirty) saveDraftNow();
      clearTimers();
      const d = {
        id: file.id,
        name: meta.name,
        parentId,
        baseRev: meta.headRevisionId,
        savedText: text,
        dirty: false,
        conflict: false,
        trashed: false,
        remoteRev: null,
        trashedPrompt: null,
      };
      doc = d;
      textarea.value = text;
      textarea.scrollTop = 0;
      textarea.setSelectionRange(0, 0);
      setStatus('saved');
      if (onChange) onChange();

      const draft = storage.get(`draft:${d.id}`);
      if (draft && typeof draft.text === 'string' && draft.text !== text) {
        if (draft.baseRev === d.baseRev) {
          textarea.value = draft.text;
          d.dirty = true;
          toast('未保存の変更を復元しました');
          setStatus('dirty');
          scheduleAutosave();
        } else {
          await resolveStaleDraft(d, draft);
        }
      } else if (draft) {
        storage.remove(`draft:${d.id}`);
      }
      if (onChange) onChange();
      return doc === d ? docInfo() : null;
    } finally {
      lockCount--;
      applyReadOnly();
      if (redirect) {
        // ゴミ箱のノートの内容を保存した新しいファイルを開く（ロック解除後に）
        setTimeout(() => open(redirect).then(() => onDocSwitched && onDocSwitched()).catch(() => {}), 0);
      }
    }
  }

  /** 何も開いていない状態にする */
  async function close() {
    openGen++;
    if (doc) {
      await waitUploads(doc.id);
      await flush();
    }
    clearTimers();
    doc = null;
    textarea.value = '';
    applyReadOnly();
    setStatus('none');
    if (onChange) onChange();
  }

  /** 'saved' | 'clean' | 'error' | 'conflict'（競合は解決のモーダルを待ってから返る） */
  async function flush() {
    clearTimeout(autosaveTimer);
    if (savePromise) await savePromise;
    const d = doc;
    if (!d || d.trashed) return 'clean';
    if (d.conflict) {
      await resolveConflict();
      return doc === d && d.conflict ? 'conflict' : 'saved';
    }
    if (!d.dirty) return 'clean';
    const r = await save();
    if (doc === d && d.conflict) return 'conflict';
    if (r === 'trashed') return 'clean';
    return r;
  }

  /** ウィンドウに戻ってきたとき、外部で更新されていて未編集なら黙って再読み込み */
  async function checkExternal() {
    const d = doc;
    if (!d || d.conflict || d.dirty || d.trashed || savePromise || lockCount > 0) return;
    try {
      const meta = await drive.getMetadata(d.id);
      if (doc !== d || d.dirty || savePromise || lockCount > 0) return;
      if (meta.trashed) {
        await handleTrashed(d);
        return;
      }
      if (meta.headRevisionId !== d.baseRev) {
        const r = await loadRemote(d);
        if (r === 'loaded') toast('外部の変更を読み込みました', { duration: 2000 });
      }
    } catch {
      /* 失敗は無視（次回の保存時に検出される） */
    }
  }

  // ---------- 本文の編集ヘルパ ----------
  /** [start,end) を newText に置き換える。可能なら undo 履歴を保つ */
  function edit(start, end, newText, selStart, selEnd = selStart) {
    if (start === end && newText === '') return;
    const before = textarea.value;
    const expected = before.slice(0, start) + newText + before.slice(end);
    let done = false;
    if (document.activeElement === textarea) {
      try {
        textarea.setSelectionRange(start, end);
        done = newText === '' ? document.execCommand('delete') : document.execCommand('insertText', false, newText);
        if (textarea.value !== expected) done = false;
      } catch {
        done = false;
      }
    }
    if (!done) {
      textarea.value = expected;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (selStart !== undefined) textarea.setSelectionRange(selStart, selEnd);
  }

  function lineRange(pos) {
    const v = textarea.value;
    const start = v.lastIndexOf('\n', pos - 1) + 1;
    let end = v.indexOf('\n', pos);
    if (end === -1) end = v.length;
    return { start, end };
  }

  function transformLine(fn) {
    const { start, end } = lineRange(textarea.selectionStart);
    const line = textarea.value.slice(start, end);
    const next = fn(line);
    if (next === null || next === line) return;
    edit(start, end, next, start + next.length);
  }

  function toggleCheckbox() {
    transformLine((line) => toggleTaskAtLine(line) ?? toTaskLine(line));
  }

  function bold() {
    const s = textarea.selectionStart;
    const e = textarea.selectionEnd;
    const sel = textarea.value.slice(s, e);
    if (s === e) edit(s, e, '****', s + 2);
    else edit(s, e, `**${sel}**`, s + 2, e + 2);
  }

  function runCommand(cmd) {
    if (!doc) return;
    if (cmd === 'task') toggleCheckbox();
    else if (cmd === 'bullet') transformLine(toggleBulletLine);
    else if (cmd === 'heading') transformLine(toggleHeadingLine);
    else if (cmd === 'bold') bold();
    else if (cmd === 'image') fileInput.click();
    if (cmd !== 'image') textarea.focus();
  }

  // ---------- イベント ----------
  function handleInput() {
    if (!doc) return;
    doc.dirty = true;
    scheduleDraft();
    if (doc.conflict) {
      setStatus('conflict');
    } else {
      setStatus('dirty');
      scheduleAutosave();
    }
    if (onChange) onChange();
  }
  textarea.addEventListener('input', handleInput);

  textarea.addEventListener('keydown', (e) => {
    if (!doc) return;
    const completion = getCompletion && getCompletion();
    if (completion && completion.handleKey(e)) return; // 補完候補の操作（IME 変換中は処理しない）
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); save(); return; }
      if (k === 'b') { e.preventDefault(); bold(); return; }
      if (k === 'e') { e.preventDefault(); onToggleMode(); return; }
      if (e.key === 'Enter') { e.preventDefault(); toggleCheckbox(); return; }
    }
    if (e.isComposing || e.keyCode === 229) return;

    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !mod) {
      if (textarea.selectionStart !== textarea.selectionEnd) return;
      const pos = textarea.selectionStart;
      const { start, end } = lineRange(pos);
      const line = textarea.value.slice(start, end);
      const whole = continueList(line);
      if (!whole) return;
      if (whole.end) {
        if (pos !== end) return;
        e.preventDefault();
        edit(start, end, '', start);
        return;
      }
      const before = continueList(textarea.value.slice(start, pos));
      if (!before || !before.prefix) return;
      e.preventDefault();
      const ins = `\n${before.prefix}`;
      edit(pos, pos, ins, pos + ins.length);
      return;
    }

    if (e.key === 'Tab' && !mod && !e.altKey) {
      const { start, end } = lineRange(textarea.selectionStart);
      const line = textarea.value.slice(start, end);
      if (!isListLine(line)) return;
      e.preventDefault();
      const next = indentLine(line, e.shiftKey ? -1 : 1);
      if (next === line) return;
      const delta = next.length - line.length;
      const caret = Math.max(start, textarea.selectionStart + delta);
      edit(start, end, next, caret);
    }
  });

  textarea.addEventListener('paste', (e) => {
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length && Array.from(files).some((f) => f.type.startsWith('image/'))) {
      e.preventDefault();
      getImages().insertFiles(files);
    }
  });
  textarea.addEventListener('dragover', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
  });
  textarea.addEventListener('drop', (e) => {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      e.preventDefault();
      getImages().insertFiles(files);
    }
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length) getImages().insertFiles(fileInput.files);
    fileInput.value = '';
  });

  // ツールバー: ボタンを押してもテキストエリアのフォーカスを奪わない
  toolbarEl.addEventListener('mousedown', (e) => {
    if (e.target.closest('[data-cmd]')) e.preventDefault();
  });
  toolbarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd]');
    if (btn) runCommand(btn.dataset.cmd);
  });

  statusEl.addEventListener('click', () => {
    if (status === 'conflict') resolveConflict().catch(() => {});
    else if (status === 'error') save().catch(() => {});
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveDraftNow();
      save().catch(() => {});
    } else {
      checkExternal();
    }
  });
  window.addEventListener('focus', checkExternal);
  window.addEventListener('pagehide', () => {
    saveDraftNow();
    save({ keepalive: true }).catch(() => {});
  });

  // ---------- 外部（preview / images / app）向け ----------
  const api = {
    insertAtCursor(text) {
      const pos = textarea.selectionEnd;
      const hasFocus = document.activeElement === textarea;
      const insertion = text;
      edit(pos, pos, insertion, pos + insertion.length);
      if (!hasFocus) textarea.setSelectionRange(pos + insertion.length, pos + insertion.length);
    },
    /** 最初に見つかった from を to に置き換える。カーソル位置はずらさない */
    replaceFirst(from, to) {
      const v = textarea.value;
      const idx = v.indexOf(from);
      if (idx < 0) return false;
      const s = textarea.selectionStart;
      const e = textarea.selectionEnd;
      const delta = to.length - from.length;
      const shift = (p) => (p >= idx + from.length ? p + delta : p > idx ? idx + to.length : p);
      edit(idx, idx + from.length, to, shift(s), shift(e));
      return true;
    },
    /** [start,end) を text に置き換え、カーソルを caret に置く（補完の挿入用） */
    replaceRange(start, end, text, caret) {
      edit(start, end, text, caret);
    },
    /** 行（0 始まり）にカーソルを移し、その付近までスクロールする（見出しリンク用） */
    gotoLine(lineIndex) {
      const lines = textarea.value.split('\n');
      if (lineIndex < 0 || lineIndex >= lines.length) return;
      let pos = 0;
      for (let i = 0; i < lineIndex; i++) pos += lines[i].length + 1;
      textarea.setSelectionRange(pos, pos);
      if (textarea.clientHeight) {
        const ratio = textarea.value.length ? pos / textarea.value.length : 0;
        textarea.scrollTop = Math.max(0, ratio * textarea.scrollHeight - textarea.clientHeight / 3);
      }
    },
    /** 画像アップロードの Promise を登録する。ノートを切り替える前に完了を待つ */
    trackUpload,
  };

  applyReadOnly();

  return {
    open,
    close,
    flush,
    save,
    saveDraftNow,
    checkExternal,
    resolveConflict,
    api,
    getText: () => textarea.value,
    /** プレビューのチェックボックス操作などで本文を差し替える */
    applyText(text) {
      if (!doc || text === textarea.value) return;
      textarea.value = text;
      handleInput();
    },
    getDoc: () => (doc ? { id: doc.id, name: doc.name, parentId: doc.parentId } : null),
    /** 名前変更後に呼ぶ。競合の基準（headRevisionId）は本文が変わらない限り変わらないので触らない */
    setName(name) {
      if (!doc) return;
      doc.name = name;
    },
    focus: () => textarea.focus(),
  };
}
