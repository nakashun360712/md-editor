// vault（ルートフォルダ以下）の全ファイルの索引。メモリのみ（localStorage には保存しない）。仕様は docs/SPEC.md §12.1。
import { FOLDER_MIME } from './md-utils.js';
import { makeIndex, parseAppConfig } from './links.js';

const CONCURRENCY = 6;
const READY_TIMEOUT_MS = 20000;
const STALE_MS = 10 * 60 * 1000;

/** 本文の版（タグの索引の差分読み込み用。§15.2）。headRevisionId が無ければ modifiedTime */
const revOf = (f) => f.headRevisionId || f.modifiedTime || null;

/** 中に入らないフォルダ（`.obsidian` を含む `.` 始まりと `.trash`） */
export const isSkippedFolder = (name) => name.startsWith('.') || name === '.trash';

/**
 * @param {object} o
 * @param {object} o.drive drive.js / mock-drive.js
 * @param {number} [o.concurrency] listChildren の同時実行数（最大 6）
 */
export function createVaultIndex({ drive, concurrency = CONCURRENCY }) {
  const limit = Math.max(1, Math.min(CONCURRENCY, concurrency));
  let rootId = null;
  let entries = new Map(); // id -> {id, name, mimeType, parentId, path, rev}
  let index = null; // makeIndex の結果（未完成なら null）。更新のたびに作り直す
  let dirty = false;
  let status = 'idle'; // 'idle' | 'building' | 'ready' | 'error'
  let builtAt = 0;
  let gen = 0;
  let buildPromise = null;
  let waiters = [];
  const listeners = new Set();

  const emit = () => listeners.forEach((fn) => fn());

  function settleWaiters(ok) {
    const w = waiters;
    waiters = [];
    w.forEach((fn) => fn(ok));
  }

  /** ルートからすべて列挙して作り直す。作り直し中も古い索引は使える */
  async function build() {
    if (!rootId) return;
    const myGen = ++gen;
    const root = rootId;
    const next = new Map();
    const queue = [{ id: root, path: '' }];
    let active = 0;
    let failed = 0;
    let rootFailed = false;

    await new Promise((resolve) => {
      const pump = () => {
        if (myGen !== gen) return resolve();
        while (active < limit && queue.length) {
          const dir = queue.shift();
          active++;
          Promise.resolve()
            .then(() => drive.listChildren(dir.id))
            .then(
              (list) => {
                if (myGen !== gen) return;
                for (const c of list) {
                  // ショートカット（§18）：リンク先が別の場所でも見えるもの・無いものは入れない。同じフォルダを2度たどらない
                  if (c.duplicate || c.broken || c.id === root || next.has(c.id)) continue;
                  const isFolder = c.mimeType === FOLDER_MIME;
                  if (isFolder && isSkippedFolder(c.name)) continue;
                  const path = dir.path ? `${dir.path}/${c.name}` : c.name;
                  next.set(c.id, { id: c.id, name: c.name, mimeType: c.mimeType, parentId: dir.id, path, rev: revOf(c) });
                  if (isFolder) queue.push({ id: c.id, path });
                }
              },
              () => {
                failed++;
                if (dir.id === root) rootFailed = true;
              },
            )
            .finally(() => {
              active--;
              pump();
            });
        }
        if (!active && !queue.length) resolve();
      };
      pump();
    });

    if (myGen !== gen) return; // 新しい build に置き換えられた
    if (rootFailed || (failed && !next.size)) {
      status = builtAt ? 'ready' : 'error'; // 作り直しの失敗は古い索引を使い続ける
      settleWaiters(!!builtAt);
      emit();
      return;
    }
    entries = next;
    dirty = true;
    index = null;
    status = 'ready';
    builtAt = Date.now();
    settleWaiters(true);
    emit();
  }

  function current() {
    if (!builtAt) return null;
    if (dirty || !index) {
      index = makeIndex([...entries.values()]);
      dirty = false;
    }
    return index;
  }

  /** 子孫の path を、親の path が変わった分だけ直す */
  function repath(id) {
    const e = entries.get(id);
    if (!e) return;
    const parent = e.parentId === rootId ? null : entries.get(e.parentId);
    e.path = parent ? `${parent.path}/${e.name}` : e.name;
    if (e.mimeType === FOLDER_MIME) {
      for (const c of entries.values()) if (c.parentId === id) repath(c.id);
    }
  }

  return {
    /** ルートが決まったら呼ぶ。裏で作り始める。 */
    start(newRootId) {
      rootId = newRootId;
      entries = new Map();
      index = null;
      dirty = false;
      builtAt = 0;
      status = 'building';
      buildPromise = build();
      return buildPromise;
    },
    /** 作り直す（ヘッダーの「更新」）。古い索引は完成まで使い続ける */
    rebuild() {
      if (!rootId) return Promise.resolve();
      if (status !== 'ready') status = 'building';
      buildPromise = build();
      return buildPromise;
    },
    /** 最後に作ってから 10 分以上経っていれば裏で作り直す（フォーカス復帰時） */
    refreshIfStale(now = Date.now()) {
      if (!rootId || !builtAt || status === 'building') return;
      if (now - builtAt >= STALE_MS) {
        status = 'building';
        buildPromise = build();
      }
    },
    /** 索引が使えるようになるまで待つ（最大 20 秒）。使えれば true、タイムアウト・失敗なら false */
    whenReady(timeoutMs = READY_TIMEOUT_MS) {
      if (current()) return Promise.resolve(true);
      if (status === 'error' || !rootId) return Promise.resolve(false);
      return new Promise((resolve) => {
        const t = setTimeout(() => {
          waiters = waiters.filter((w) => w !== done);
          resolve(false);
        }, timeoutMs);
        const done = (ok) => {
          clearTimeout(t);
          resolve(ok);
        };
        waiters.push(done);
      });
    },
    /** makeIndex の結果。未完成なら null */
    get: current,
    getStatus: () => status,
    /** 状態が変わったとき（完成・作り直し完了）に呼ばれる */
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** ルートからのフォルダのパス（セグメント配列）から ID を探す。無ければ null */
    findFolderId(segs) {
      if (!segs.length) return rootId;
      const want = segs.join('/').normalize('NFC').toLowerCase();
      for (const e of entries.values()) {
        if (e.mimeType === FOLDER_MIME && e.path.normalize('NFC').toLowerCase() === want) return e.id;
      }
      return null;
    },
    /** アプリ内で作成・アップロードしたファイル / フォルダを追加する */
    add(file) {
      const parentId = file.parents && file.parents[0];
      if (!rootId || !parentId) return;
      const isFolder = file.mimeType === FOLDER_MIME;
      if (isFolder && isSkippedFolder(file.name)) return;
      if (parentId !== rootId && !entries.has(parentId)) return; // 索引の対象外の場所
      const parent = parentId === rootId ? null : entries.get(parentId);
      const path = parent ? `${parent.path}/${file.name}` : file.name;
      entries.set(file.id, { id: file.id, name: file.name, mimeType: file.mimeType, parentId, path, rev: revOf(file) });
      dirty = true;
      emit();
    },
    rename(id, newName) {
      const e = entries.get(id);
      if (!e) return;
      e.name = newName;
      repath(id);
      dirty = true;
      emit();
    },
    /** 削除（ゴミ箱へ）。フォルダなら中身も取り除く */
    remove(id) {
      if (!entries.has(id)) return;
      const doomed = new Set([id]);
      for (let grew = true; grew; ) {
        grew = false;
        for (const e of entries.values()) {
          if (!doomed.has(e.id) && doomed.has(e.parentId)) {
            doomed.add(e.id);
            grew = true;
          }
        }
      }
      doomed.forEach((d) => entries.delete(d));
      dirty = true;
      emit();
    },
    /** ルートからのノートのパス（例 `研究/メモ.md`）。索引に無ければ null */
    pathOf(id) {
      const e = entries.get(id);
      return e ? e.path : null;
    },
  };
}

/** ルート直下の `.obsidian/app.json` を読む。無ければ null、壊れていれば {}（§12.5） */
export async function readVaultAppConfig(drive, rootId) {
  try {
    const dir = await drive.findChild(rootId, '.obsidian', { folder: true });
    if (!dir) return null;
    const f = await drive.findChild(dir.id, 'app.json');
    if (!f) return null;
    return parseAppConfig(await drive.readText(f.id));
  } catch {
    return null;
  }
}
