// テキストエリア編集・ツールバー・リスト継続・自動保存・競合処理・下書き。
import {
  continueList, toggleTaskAtLine, toTaskLine, toggleBulletLine, toggleHeadingLine,
  indentLine, isListLine, conflictFileName,
} from './md-utils.js';
import { storage } from './config.js';
import { choiceDialog, toast } from './ui.js';

const AUTOSAVE_MS = 1500;
const DRAFT_MS = 300;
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
 */
export function createEditor({ textarea, statusEl, toolbarEl, fileInput, drive, onToggleMode, onChange, onFolderChanged, getImages }) {
  /** @type {null | {id, name, parentId, baseVersion, savedText, dirty, conflict}} */
  let doc = null;
  let autosaveTimer = null;
  let draftTimer = null;
  let savePromise = null;
  let retryTimer = null;
  let status = 'none';

  function setStatus(s) {
    status = s;
    statusEl.textContent = STATUS_LABEL[s] || '';
    statusEl.dataset.status = s;
    statusEl.classList.toggle('clickable', s === 'conflict');
  }

  // ---------- 下書き ----------
  function saveDraftNow() {
    clearTimeout(draftTimer);
    if (!doc) return;
    if (doc.dirty) {
      storage.set(`draft:${doc.id}`, { text: textarea.value, baseVersion: doc.baseVersion, savedAt: Date.now() });
    }
  }
  function scheduleDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraftNow, DRAFT_MS);
  }

  // ---------- 保存 ----------
  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => save(), AUTOSAVE_MS);
  }

  /** 保存（直列化。保存中の入力は完了後にもう一度保存する） */
  function save() {
    if (!savePromise) {
      savePromise = runSave().finally(() => {
        savePromise = null;
      });
    }
    return savePromise;
  }

  async function runSave() {
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    while (doc && doc.dirty && !doc.conflict) {
      const d = doc;
      const text = textarea.value;
      setStatus('saving');
      try {
        const current = await drive.getMetadata(d.id);
        if (current.version !== d.baseVersion) {
          d.conflict = true;
          setStatus('conflict');
          saveDraftNow();
          resolveConflict();
          return;
        }
        const res = await drive.updateText(d.id, text);
        d.baseVersion = res.version;
        d.savedText = text;
        if (doc === d && textarea.value === text) {
          d.dirty = false;
          storage.remove(`draft:${d.id}`);
          setStatus('saved');
        }
      } catch (e) {
        setStatus('error');
        saveDraftNow();
        if (e.status !== 401) toast(`保存に失敗しました: ${e.message}`, { error: true });
        retryTimer = setTimeout(() => save(), 15000);
        return;
      }
    }
  }

  /** 競合モーダル（§6.2 の3択＋あとで決める） */
  async function resolveConflict() {
    const d = doc;
    if (!d || !d.conflict) return;
    const choice = await choiceDialog({
      title: '競合が見つかりました',
      message: `「${d.name}」は、開いた後に別の場所で変更されました。どうしますか？`,
      choices: [
        { label: 'Drive の内容を読み込む（自分の変更を破棄）', value: 'theirs' },
        { label: '自分の内容で上書き', value: 'mine', variant: 'danger' },
        { label: '自分の内容を別ファイルとして保存', value: 'copy' },
      ],
      cancelLabel: 'あとで決める',
      dismissable: false,
    });
    if (doc !== d) return;
    try {
      if (choice === 'theirs') {
        await loadRemote(d);
        toast('Drive の内容を読み込みました');
      } else if (choice === 'mine') {
        const res = await drive.updateText(d.id, textarea.value);
        d.baseVersion = res.version;
        d.savedText = textarea.value;
        d.conflict = false;
        d.dirty = false;
        storage.remove(`draft:${d.id}`);
        setStatus('saved');
        toast('自分の内容で上書きしました');
      } else if (choice === 'copy') {
        const name = conflictFileName(d.name, new Date());
        await drive.createText(d.parentId, name, textarea.value);
        await loadRemote(d);
        if (onFolderChanged) onFolderChanged(d.parentId);
        toast(`別ファイルに保存しました: ${name}`);
      }
    } catch (e) {
      setStatus('conflict');
      toast(`競合の解決に失敗しました: ${e.message}`, { error: true });
    }
  }

  /** Drive の最新内容を読み込んで画面に反映する（未保存の変更は破棄） */
  async function loadRemote(d) {
    const meta = await drive.getMetadata(d.id);
    const text = await drive.readText(d.id);
    if (doc !== d) return;
    d.baseVersion = meta.version;
    d.savedText = text;
    d.dirty = false;
    d.conflict = false;
    storage.remove(`draft:${d.id}`);
    setText(text);
    setStatus('saved');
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
  async function open(file) {
    if (doc && doc.id === file.id) return;
    await flush();
    clearTimeout(autosaveTimer);
    clearTimeout(retryTimer);
    textarea.readOnly = true;
    setStatus('none');
    try {
      const meta = await drive.getMetadata(file.id);
      const text = await drive.readText(file.id);
      const d = {
        id: file.id,
        name: meta.name,
        parentId: (meta.parents && meta.parents[0]) || file.parents?.[0] || null,
        baseVersion: meta.version,
        savedText: text,
        dirty: false,
        conflict: false,
      };
      doc = d;
      textarea.value = text;
      textarea.scrollTop = 0;
      textarea.setSelectionRange(0, 0);
      setStatus('saved');

      const draft = storage.get(`draft:${d.id}`);
      if (draft && typeof draft.text === 'string' && draft.text !== text) {
        textarea.value = draft.text;
        d.dirty = true;
        if (draft.baseVersion === meta.version) {
          toast('未保存の変更を復元しました');
          setStatus('dirty');
          scheduleAutosave();
        } else {
          d.baseVersion = draft.baseVersion;
          save(); // バージョン不一致 → 競合モーダルになる
        }
      } else if (draft) {
        storage.remove(`draft:${d.id}`);
      }
      if (onChange) onChange();
      return d;
    } finally {
      textarea.readOnly = !doc;
    }
  }

  /** 何も開いていない状態にする */
  async function close() {
    await flush();
    doc = null;
    textarea.value = '';
    textarea.readOnly = true;
    setStatus('none');
    if (onChange) onChange();
  }

  async function flush() {
    clearTimeout(autosaveTimer);
    if (savePromise) await savePromise;
    if (doc && doc.dirty && !doc.conflict) await save();
  }

  /** ウィンドウに戻ってきたとき、外部で更新されていて未編集なら黙って再読み込み */
  async function checkExternal() {
    const d = doc;
    if (!d || d.conflict || d.dirty || savePromise) return;
    try {
      const meta = await drive.getMetadata(d.id);
      if (doc !== d || d.dirty || savePromise) return;
      if (meta.version !== d.baseVersion) {
        await loadRemote(d);
        toast('外部の変更を読み込みました', { duration: 2000 });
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
    if (status === 'conflict') resolveConflict();
    else if (status === 'error') save();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      saveDraftNow();
      save();
    } else {
      checkExternal();
    }
  });
  window.addEventListener('focus', checkExternal);
  window.addEventListener('pagehide', () => {
    saveDraftNow();
    save();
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
  };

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
    /** 名前変更後に呼ぶ。rename でも version が進むため、競合扱いにならないよう baseVersion も更新する */
    setName(name, version) {
      if (!doc) return;
      doc.name = name;
      if (version) doc.baseVersion = version;
    },
    focus: () => textarea.focus(),
  };
}
