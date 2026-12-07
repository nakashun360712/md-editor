// 設定ファイル。
// CLIENT_ID は秘密情報ではないので、公開リポジトリにそのまま書いてよい。
// 取得手順は docs/SETUP.md を参照。

// ↓↓↓ ここを自分の OAuth クライアント ID に書き換える ↓↓↓
export const CLIENT_ID = '888934149942-lgdlqsiahba6i7g1p29ntfpouh3u7dmb.apps.googleusercontent.com';
// ↑↑↑ ここまで ↑↑↑

export const SCOPE = 'https://www.googleapis.com/auth/drive';

/** CLIENT_ID がプレースホルダのままなら false */
export function isClientIdSet() {
  return !!CLIENT_ID && !CLIENT_ID.startsWith('YOUR_CLIENT_ID');
}

/** デモモード（?demo=1）か */
export function isDemo() {
  return new URLSearchParams(location.search).has('demo');
}

// localStorage のラッパー。デモモードでは本番データと混ざらないよう接頭辞を付ける。
const PREFIX = isDemo() ? 'demo:' : '';

export const storage = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(PREFIX + key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  /** 保存できたら true（容量超過などで保存できなければ false。呼び出し側が無視してもよい） */
  set(key, value) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      /* 無視 */
    }
  },
};
