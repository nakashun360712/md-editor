// vault（ルートフォルダ）の外にあるファイルの検索（仕様は docs/SPEC.md §13）。
// 解決できなかった .md 以外のリンク・埋め込みの名前を、1つのノートの描画につき1回の問い合わせ（findManyByName）でまとめて探す。
// 結果はセッション中メモリにキャッシュする（見つからなかった名前も「無し」として覚える）。サイドバーの「更新」で clear() する。
import { sortOutsideEntries } from './links.js';

const nfc = (s) => String(s).normalize('NFC');
const COALESCE_MS = 30; // この時間内に出た名前は1回の問い合わせにまとめる（リンクと画像で別々に呼ばれるため）

/**
 * @param {object} o
 * @param {object} o.drive drive.js / mock-drive.js（findManyByName, getMetadata を使う）
 * @param {number} [o.coalesceMs] 問い合わせをまとめる待ち時間（ミリ秒）
 */
export function createOutsideLookup({ drive, coalesceMs = COALESCE_MS }) {
  let gen = 0;
  let found = new Map(); // NFC の名前 -> 新しい順に並べたエントリ配列（空 = 無し）
  let pending = new Map(); // NFC の名前 -> Promise<エントリ配列>（問い合わせ中）
  let folders = new Map(); // フォルダ ID -> Promise<フォルダ名（取れなければ ''）>
  let queue = new Map(); // NFC の名前 -> {resolve, reject}（まだ問い合わせていないもの）
  let timer = null;

  /** 待っている名前を1回の findManyByName にまとめて問い合わせる */
  async function flush() {
    timer = null;
    const q = queue;
    queue = new Map();
    try {
      const map = await drive.findManyByName([...q.keys()]);
      for (const [k, h] of q) h.resolve(sortOutsideEntries(map.get(k) || map.get(k.normalize('NFD')) || []));
    } catch (e) {
      for (const h of q.values()) h.reject(e);
    }
  }

  function enqueue(k) {
    return new Promise((resolve, reject) => {
      queue.set(k, { resolve, reject });
      if (!timer) timer = setTimeout(flush, coalesceMs);
    });
  }

  return {
    /**
     * 名前をまとめて探す。キャッシュ・問い合わせ中に無い名前だけを findManyByName で問い合わせる
     * （短い時間内に複数回呼ばれても、1つのノートの描画で出た名前は1回の問い合わせにまとまる）。
     * 問い合わせが失敗した名前は結果に含めない（キャッシュもしない。呼び出し側は未解決のまま表示する）。
     * @param {string[]} names
     * @returns {Promise<Map<string, object[]>>} NFC の名前 -> 更新日時の新しい順のエントリ配列
     */
    async lookup(names) {
      const keys = [...new Set(names.map(nfc))];
      const myGen = gen;
      for (const k of keys) {
        if (found.has(k) || pending.has(k)) continue;
        const p = enqueue(k);
        pending.set(k, p);
        p.then(
          (list) => {
            if (myGen === gen) {
              found.set(k, list);
              pending.delete(k);
            }
          },
          () => {
            if (myGen === gen) pending.delete(k);
          },
        );
      }
      const out = new Map();
      const waits = keys.map((k) => (found.has(k) ? Promise.resolve(found.get(k)) : pending.get(k)));
      await Promise.all(
        keys.map(async (k, i) => {
          try {
            out.set(k, await waits[i]);
          } catch {
            /* 失敗した名前は含めない */
          }
        }),
      );
      return out;
    },

    /** Drive 上のフォルダ名（title 表示・選択モーダル用）。取れなければ ''。結果はキャッシュする */
    folderName(folderId) {
      if (!folderId) return Promise.resolve('');
      if (!folders.has(folderId)) {
        folders.set(
          folderId,
          Promise.resolve()
            .then(() => drive.getMetadata(folderId))
            .then((m) => m.name || '', () => ''),
        );
      }
      return folders.get(folderId);
    },

    /** キャッシュを捨てる（サイドバーの「更新」・ルート変更） */
    clear() {
      gen++;
      found = new Map();
      pending = new Map();
      folders = new Map();
    },
  };
}
