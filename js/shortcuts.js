// Google ドライブの「ショートカット」と、URL を書いた「リンク用ファイル」（`名前.link.md`。§22）を、リンク先のノート / フォルダとして扱うための層（仕様は docs/SPEC.md §18）。
// drive.js / mock-drive.js を包み、同じインターフェースを返す。id は常にリンク先のもの（本文の読み書きは元のファイルに届く）で、
// 名前と親フォルダはショートカットの置き場所のものに見せる。名前変更・削除は、呼び出し側が shortcutId を渡して行う。
import { FOLDER_MIME, SHORTCUT_MIME, sortEntries } from './md-utils.js';
import { isLinkFileName, linkFileBase, linkFileTarget } from './links.js';

const MAX_DEPTH = 20;

const isShortcut = (e) => !!e && e.mimeType === SHORTCUT_MIME;
const isLinkFile = (e) => !!e && e.mimeType !== FOLDER_MIME && !isShortcut(e) && isLinkFileName(e.name);
const isNoteOrFolder = (e) => e.mimeType === FOLDER_MIME || /\.md$/i.test(e.name);

/** 表示する名前。リンク先が .md なのにショートカットの名前に .md が無ければ補う（「〜 のショートカット」など） */
function shownName(shortcutName, target) {
  if (target.mimeType !== FOLDER_MIME && /\.md$/i.test(target.name) && !/\.md$/i.test(shortcutName)) return `${shortcutName}.md`;
  return shortcutName;
}

/**
 * @param {object} raw drive.js / mock-drive.js
 * @param {object} [o]
 * @param {(targetId: string) => void} [o.onPlaceChange] リンク先の見かけの名前・場所が変わった（メタデータのキャッシュの破棄用）
 *
 * 返すエントリに付く印：
 * - shortcutId: ショートカット自体の id（id はリンク先）
 * - duplicate: 同じリンク先がルート配下の別の場所にもある（索引には入れない）
 * - broken: リンク先が無い・開けない（id はショートカット自体のもの）
 */
export function withShortcuts(raw, { onPlaceChange = () => {} } = {}) {
  let rootId = null;
  // リンク先の id -> {shortcutId, name, parentId}。ルートの外にあるものだけ。最初に見つけた置き場所を使う
  const places = new Map();
  const linkTargets = new Map(); // リンク用ファイルの id -> {rev, target}（本文を毎回読まないため）
  const linkFiles = new Set(); // リンクとして扱っているリンク用ファイルの id（名前変更で `.link.md` を保つため）
  let realParents = new Map(); // id -> Promise<実際の親の id | null>

  function parentOf(id) {
    if (!realParents.has(id)) {
      const p = raw.getMetadata(id).then((m) => (m.parents && m.parents[0]) || null);
      realParents.set(id, p);
      p.catch(() => realParents.delete(id));
    }
    return realParents.get(id);
  }

  /** ショートカットを使わずに（または別のショートカットのフォルダの中で）たどり着けるか。'root' | 'linked' | null */
  async function reachable(target) {
    if (target.id === rootId) return 'root';
    let cur = target.parents && target.parents[0];
    let linked = false;
    for (let i = 0; i < MAX_DEPTH && cur; i++) {
      if (cur === rootId) return 'root';
      if (places.has(cur)) linked = true;
      try {
        cur = await parentOf(cur);
      } catch {
        break; // 共有されたファイルなど、親が見えないもの
      }
    }
    return linked ? 'linked' : null;
  }

  function setPlace(id, place) {
    const old = places.get(id);
    if (place) places.set(id, place);
    else places.delete(id);
    if (!old || !place || old.name !== place.name || old.parentId !== place.parentId) onPlaceChange(id);
  }

  /** リンク先のメタデータ。無い・ゴミ箱・権限なしは null。それ以外の失敗は投げる */
  async function readTarget(id) {
    if (!id) return null;
    try {
      const t = await raw.getMetadata(id);
      return t.trashed || isShortcut(t) || isLinkFile(t) ? null : t;
    } catch (e) {
      if (e.status === 403 || e.status === 404) return null;
      throw e;
    }
  }

  /** リンク用ファイルに書かれたリンク先の id。ドライブの URL が無ければ null */
  async function readLinkFile(f) {
    const rev = f.headRevisionId || f.modifiedTime;
    const known = linkTargets.get(f.id);
    if (known && known.rev === rev) return known.target;
    const target = linkFileTarget(await raw.readText(f.id));
    linkTargets.set(f.id, { rev, target });
    return target;
  }

  /** このショートカットで見せていた場所を消す（リンク先が変わった・無くなったとき） */
  function dropPlaces(shortcutId, exceptId = null) {
    for (const [id, p] of [...places]) if (p.shortcutId === shortcutId && id !== exceptId) setPlace(id, null);
  }

  async function resolve(s, parentId) {
    const link = isLinkFile(s);
    const targetId = link ? await readLinkFile(s) : s.shortcutDetails && s.shortcutDetails.targetId;
    const target = await readTarget(targetId);
    // ドライブの URL が無い、または .md でもフォルダでもないものへのリンクは、ふつうのノートとして見せる（書き直せるように）
    if (link && (!targetId || (target && !isNoteOrFolder(target)))) {
      dropPlaces(s.id);
      linkFiles.delete(s.id);
      return s;
    }
    if (link) linkFiles.add(s.id);
    const label = link ? linkFileBase(s.name) : s.name;
    if (!target) {
      dropPlaces(s.id);
      return { ...s, name: link ? `${label}.md` : label, broken: true };
    }
    const via = await reachable(target);
    const name = shownName(label, target);
    dropPlaces(s.id, target.id);
    // ここから await しない（同時に解決した別のショートカットと置き場所を取り合わないように）
    const cur = places.get(target.id);
    const mine = !!cur && cur.shortcutId === s.id;
    if (via === 'root') {
      if (cur) setPlace(target.id, null);
    } else if (mine || (!cur && !via)) {
      setPlace(target.id, { shortcutId: s.id, name, parentId });
      return { ...target, name, parents: [parentId], shortcutId: s.id };
    }
    return { ...target, name, parents: [parentId], shortcutId: s.id, duplicate: true };
  }

  /** ルートの外のファイルを、ショートカットの名前と場所に見せる */
  function placed(m) {
    const p = m && places.get(m.id);
    return p ? { ...m, name: p.name, parents: [p.parentId], shortcutId: p.shortcutId } : m;
  }

  return {
    ...raw,

    /** ルートが変わった */
    setShortcutRoot(id) {
      rootId = id;
      places.clear();
      linkFiles.clear();
      realParents = new Map();
    },
    /** 「更新」：移動されたファイルを見直せるように、親のキャッシュを捨てる */
    refreshShortcuts() {
      realParents = new Map();
    },
    /** リンク先の id -> {shortcutId, name, parentId}。ショートカットで見えているものでなければ null */
    placeOf: (id) => places.get(id) || null,
    /** ショートカットの置き場所ではなく、実際の親フォルダの id */
    realParentOf: (id) => parentOf(id),

    async listChildren(folderId) {
      const list = await raw.listChildren(folderId);
      const out = await Promise.all(list.map((e) => (isShortcut(e) || isLinkFile(e) ? resolve(e, folderId) : e)));
      const alive = new Set(list.map((e) => e.id));
      for (const [id, p] of [...places]) if (p.parentId === folderId && !alive.has(p.shortcutId)) setPlace(id, null);
      return sortEntries(out.map((e) => (!e.shortcutId && places.has(e.id) ? { ...e, duplicate: true } : e)));
    },

    async getMetadata(id) {
      return placed(await raw.getMetadata(id));
    },

    async findChild(parentId, name, { folder = false } = {}) {
      const direct = await raw.findChild(parentId, name, { folder });
      if (direct && !isShortcut(direct)) return direct;
      // 隠しフォルダ・設定ファイルなどは、リンク用ファイルでは置き換えない
      const base = folder ? name : /\.md$/i.test(name) ? name.replace(/\.md$/i, '') : '';
      const s =
        direct ||
        (folder ? await raw.findChild(parentId, name) : null) ||
        (base && !base.startsWith('.') ? await raw.findChild(parentId, `${base}.link.md`) : null);
      if (!isShortcut(s) && !isLinkFile(s)) return null;
      const r = await resolve(s, parentId);
      if (r.broken) return folder ? null : r;
      if (!r.shortcutId) return null; // リンクになっていないリンク用ファイル
      return (r.mimeType === FOLDER_MIME) === folder ? r : null;
    },

    // ドライブ全体から探すものは、ショートカット自体を除く（リンク先が別に見つかる）
    async findByName(name) {
      return (await raw.findByName(name)).filter((e) => !isShortcut(e)).map(placed);
    },
    async findManyByName(names) {
      const map = await raw.findManyByName(names);
      for (const [k, list] of map) map.set(k, list.filter((e) => !isShortcut(e)));
      return map;
    },
    async search(text) {
      return (await raw.search(text)).filter((e) => !isShortcut(e) && !linkFiles.has(e.id)).map(placed);
    },

    async rename(id, newName) {
      const rawName = linkFiles.has(id) && !isLinkFileName(newName) ? `${newName.replace(/\.md$/i, '')}.link.md` : newName;
      const res = await raw.rename(id, rawName);
      for (const [t, p] of places) if (p.shortcutId === id) setPlace(t, { ...p, name: newName });
      return res;
    },
    async trash(id) {
      const res = await raw.trash(id);
      dropPlaces(id);
      linkFiles.delete(id);
      return res;
    },
  };
}
