// 全ノートのタグの索引。vault の索引（§12.1）の .md を読み、headRevisionId が変わったものだけ読み直す。
// 抜き出したタグは localStorage にキャッシュする（本文は保存しない）。仕様は docs/SPEC.md §15.2。
import { extractTags, summarizeTags, tagKey } from './tags.js';
import { fileKind } from './links.js';

const CACHE_KEY = 'tagCache';
const CACHE_VERSION = 1;
const CONCURRENCY = 4;
const SAVE_EVERY = 25;

const sameTags = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);

/**
 * @param {object} o
 * @param {object} o.drive drive.js / mock-drive.js（readText を使う）
 * @param {object} o.vault createVaultIndex の戻り値
 * @param {{get: (key: string, fallback?: any) => any, set: (key: string, value: any) => boolean}} o.store config.js の storage
 * @param {number} [o.concurrency]
 */
export function createTagIndex({ drive, vault, store, concurrency = CONCURRENCY }) {
  const limit = Math.max(1, Math.min(CONCURRENCY, concurrency));
  let rootId = null;
  let cache = new Map(); // id -> {rev, tags}
  const live = new Map(); // id -> tags（開いているノートの編集中の本文から。キャッシュには書かない）
  let status = 'idle'; // 'idle' | 'loading' | 'ready'
  let done = 0;
  let total = 0;
  let gen = 0;
  let running = null;
  let again = false;
  let summary = null; // summarizeTags の結果（変わったら null にして作り直す）
  const listeners = new Set();

  const emit = () => {
    summary = null;
    listeners.forEach((fn) => fn());
  };

  function load(id) {
    const saved = store.get(CACHE_KEY, null);
    cache = new Map();
    if (!saved || saved.v !== CACHE_VERSION || saved.rootId !== id || !saved.notes) return;
    for (const [nid, arr] of Object.entries(saved.notes)) {
      if (Array.isArray(arr) && arr.length) cache.set(nid, { rev: arr[0], tags: arr.slice(1) });
    }
  }

  function save() {
    if (!rootId) return;
    const notes = {};
    for (const [id, c] of cache) notes[id] = [c.rev, ...c.tags];
    store.set(CACHE_KEY, { v: CACHE_VERSION, rootId, notes });
  }

  /** vault の .md と見比べて、新しい・変わったノートだけ読む */
  async function syncOnce(myGen) {
    const index = vault.get();
    if (!index) return;
    const notes = index.files.filter((e) => fileKind(e.name) === 'note');
    const ids = new Set(notes.map((e) => e.id));
    let removed = false;
    for (const id of [...cache.keys()]) {
      if (!ids.has(id)) {
        cache.delete(id);
        removed = true;
      }
    }
    for (const id of [...live.keys()]) if (!ids.has(id)) live.delete(id);
    const todo = notes.filter((e) => {
      const c = cache.get(e.id);
      return !c || c.rev !== (e.rev ?? null);
    });
    if (removed) save();
    if (!todo.length) {
      status = 'ready';
      emit();
      return;
    }
    status = 'loading';
    done = 0;
    total = todo.length;
    emit();
    let sinceSave = 0;
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const e = todo[next++];
        try {
          const text = await drive.readText(e.id);
          if (myGen !== gen) return;
          cache.set(e.id, { rev: e.rev ?? null, tags: extractTags(text) });
          live.delete(e.id);
          if (++sinceSave >= SAVE_EVERY) {
            sinceSave = 0;
            save();
          }
        } catch {
          /* 読めなかったノートは次の機会に読み直す（キャッシュに入れない） */
        }
        if (myGen !== gen) return;
        done++;
        emit();
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, todo.length) }, worker));
    if (myGen !== gen) return;
    save();
    status = 'ready';
    emit();
  }

  /** 読み込みを始める。実行中なら、終わったあとにもう一度だけ走らせる */
  function sync() {
    if (!rootId || !vault.get()) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    const myGen = gen;
    running = (async () => {
      try {
        do {
          again = false;
          await syncOnce(myGen);
        } while (again && myGen === gen);
      } finally {
        if (myGen === gen) running = null;
      }
    })();
    return running;
  }

  vault.onChange(() => {
    if (vault.get()) sync();
  });

  /** いま使うタグ（編集中のものがあればそれ） */
  function entries() {
    const out = new Map();
    for (const [id, c] of cache) out.set(id, c.tags);
    for (const [id, tags] of live) out.set(id, tags);
    return out;
  }

  function current() {
    if (!summary) summary = summarizeTags(entries());
    return summary;
  }

  return {
    /** ルートが決まったら呼ぶ。キャッシュを読み、vault の索引ができたら差分を読む */
    start(newRootId) {
      gen++;
      running = null;
      again = false;
      rootId = newRootId;
      live.clear();
      load(newRootId);
      status = 'idle';
      done = 0;
      total = 0;
      emit();
      return sync();
    },
    sync,
    /** 開いているノートの編集中の本文を反映する（タグが変わったときだけ通知） */
    setLive(id, text) {
      if (!id) return;
      const tags = extractTags(text);
      const cur = live.get(id) || (cache.get(id) && cache.get(id).tags) || [];
      if (sameTags(cur, tags) && (live.has(id) || cache.has(id))) return;
      live.set(id, tags);
      emit();
    },
    /** summarizeTags の結果（キーは tagKey） */
    summary: current,
    /** タグ（と子孫のタグ）が付いたノートの id の集合。無ければ空 */
    noteIds(name) {
      const t = current().get(tagKey(name));
      return t ? t.all : new Set();
    },
    /** タグの表示名（無ければ渡した名前のまま） */
    displayName(name) {
      const t = current().get(tagKey(name));
      return t ? t.name : name;
    },
    getStatus: () => ({ status, done, total }),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
