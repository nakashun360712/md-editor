// ピン留め（§16）。vault の `.obsidian/bookmarks.json`（Obsidian のブックマーク）を読み書きする。
// 書き込みは毎回 Drive から読み直してから行う（ほかの端末や Obsidian での変更を消さないため）。
import { parseBookmarks, serializeBookmarks, pinnedNotes, isPinned, addPin, removePin, renamePath, removePath } from './bookmarks.js';

const DIR = '.obsidian';
const FILE = 'bookmarks.json';
const MIME = 'application/json';
const STALE_MS = 60 * 1000;

/**
 * @param {object} o
 * @param {object} o.drive drive.js / mock-drive.js
 * @param {(e: Error) => void} [o.onError] 書き込みに失敗したとき
 */
export function createPins({ drive, onError = () => {} }) {
  let rootId = null;
  let data = null; // parseBookmarks の結果（未読み込み・壊れていれば null）
  let status = 'idle'; // 'idle' | 'loading' | 'ready' | 'invalid' | 'error'
  let loadedAt = 0;
  let gen = 0;
  let pending = 0; // 書き込み待ちの数
  let queue = Promise.resolve();
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn());

  /** Drive から読む。{data, dirId, fileId}。壊れていれば data は null */
  async function readFresh() {
    const dir = await drive.findChild(rootId, DIR, { folder: true });
    const file = dir ? await drive.findChild(dir.id, FILE) : null;
    const text = file ? await drive.readText(file.id) : '';
    return { data: parseBookmarks(text), dirId: dir ? dir.id : null, fileId: file ? file.id : null };
  }

  async function load() {
    if (!rootId) return;
    const myGen = gen;
    if (status !== 'ready') status = 'loading';
    emit();
    try {
      const r = await readFresh();
      if (myGen !== gen || pending) return; // ルートが変わった・書き込み中（書き込みのほうが新しい）
      data = r.data;
      status = r.data ? 'ready' : 'invalid';
    } catch {
      if (myGen !== gen) return;
      if (status !== 'ready') status = 'error'; // 読み直しの失敗は前の結果を使い続ける
    }
    loadedAt = Date.now();
    emit();
  }

  /** 読み直してから fn を当てて書く。変わらなければ書かない */
  async function write(fn) {
    const myGen = gen;
    const r = await readFresh();
    if (myGen !== gen) return;
    if (!r.data) throw new Error(`${DIR}/${FILE} の形式が正しくないため、書き換えませんでした`);
    const next = fn(r.data);
    if (next !== r.data) {
      const text = serializeBookmarks(next);
      if (r.fileId) await drive.updateText(r.fileId, text, { mimeType: MIME });
      else {
        const dirId = r.dirId || (await drive.createFolder(rootId, DIR)).id;
        await drive.createText(dirId, FILE, text, MIME);
      }
    }
    if (myGen !== gen) return;
    if (pending === 1) {
      data = next; // ほかの端末での変更も取り込んだ最新の状態
      status = 'ready';
      loadedAt = Date.now();
    }
  }

  /** 画面には先に反映し、Drive への書き込みは順番に行う。書けなければ読み直す */
  function mutate(fn) {
    if (status === 'invalid') {
      onError(new Error(`${DIR}/${FILE} の形式が正しくないため、ピン留めを変更できません`));
      return Promise.resolve(false);
    }
    if (!rootId) return Promise.resolve(false);
    const before = data || { items: [] };
    const after = fn(before);
    if (after === before && data) return Promise.resolve(true);
    data = after;
    emit();
    pending++;
    const myGen = gen;
    const job = queue.then(() => write(fn));
    queue = job.then(
      () => {},
      () => {},
    );
    return job.then(
      () => {
        if (myGen !== gen) return false;
        pending--;
        emit();
        return true;
      },
      async (e) => {
        if (myGen !== gen) return false;
        pending--;
        onError(e);
        if (!pending) await load(); // 画面に先に出した変更を取り消し、Drive の状態に戻す
        else emit();
        return false;
      },
    );
  }

  return {
    /** ルートが決まったら呼ぶ */
    start(newRootId) {
      gen++;
      rootId = newRootId;
      data = null;
      status = 'idle';
      pending = 0;
      queue = Promise.resolve();
      loadedAt = 0;
      return load();
    },
    /** 読み直す（サイドバーの「更新」） */
    reload: () => load(),
    /** 最後に読んでから 1 分以上経っていれば読み直す（フォーカス復帰時。ほかの端末での変更の反映） */
    refreshIfStale(now = Date.now()) {
      if (!rootId || pending || status === 'loading') return;
      if (now - loadedAt >= STALE_MS) load();
    },
    /** @returns {{path: string, subpath: string, title: string}[]} */
    list: () => pinnedNotes(data),
    isPinned: (path) => !!path && isPinned(data, path),
    getStatus: () => status,
    pin: (path) => mutate((d) => addPin(d, path)),
    unpin: (path, subpath = '') => mutate((d) => removePin(d, path, subpath)),
    /** ノート / フォルダの名前を変えた（ピン留めに無ければ Drive には触らない） */
    renamed(oldPath, newPath) {
      if (!data || renamePath(data, oldPath, newPath) === data) return Promise.resolve(true);
      return mutate((d) => renamePath(d, oldPath, newPath));
    },
    /** ノート / フォルダをゴミ箱に入れた */
    removed(path) {
      if (!data || removePath(data, path) === data) return Promise.resolve(true);
      return mutate((d) => removePath(d, path));
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
