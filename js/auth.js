// Google OAuth 2.0 implicit フロー（リダイレクト方式）。ポップアップ・GIS は使わない。
import { CLIENT_ID, SCOPE } from './config.js';

const TOKEN_KEY = 'auth:token';
const STATE_KEY = 'auth:state';

let beforeSignIn = null;

/** signIn() の直前に呼ぶ処理（未保存内容の下書き保存）を登録する */
export function setBeforeSignIn(fn) {
  beforeSignIn = fn;
}

/** リダイレクト URI。末尾の index.html は除いて正規化する */
export function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

function randomState() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 認可画面から戻ってきたときの hash を処理する。
 * @returns {{handled: boolean, error?: string}}
 */
export function handleRedirect() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return { handled: false };
  const params = new URLSearchParams(hash);
  if (!params.has('access_token') && !params.has('error')) return { handled: false };

  const expected = sessionStorage.getItem(STATE_KEY) || localStorage.getItem(STATE_KEY);
  sessionStorage.removeItem(STATE_KEY);
  localStorage.removeItem(STATE_KEY);
  history.replaceState(null, '', location.pathname + location.search);

  if (params.has('error')) {
    return { handled: true, error: `ログインに失敗しました（${params.get('error')}）` };
  }
  if (!expected || params.get('state') !== expected) {
    return { handled: true, error: 'ログインの状態が一致しませんでした。もう一度お試しください。' };
  }
  const expiresIn = parseInt(params.get('expires_in') || '3600', 10);
  localStorage.setItem(
    TOKEN_KEY,
    JSON.stringify({ token: params.get('access_token'), expiresAt: Date.now() + expiresIn * 1000 }),
  );
  return { handled: true };
}

/** 有効期限の 60 秒前を過ぎていたら null */
export function getToken() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    if (!t || !t.token) return null;
    if (Date.now() > t.expiresAt - 60 * 1000) return null;
    return t.token;
  } catch {
    return null;
  }
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

/** ログイン（リダイレクト開始）。呼ぶ前に未保存内容を下書き保存する */
export function signIn() {
  try {
    if (beforeSignIn) beforeSignIn();
  } catch {
    /* 下書き保存の失敗でログインを止めない */
  }
  const state = randomState();
  sessionStorage.setItem(STATE_KEY, state);
  localStorage.setItem(STATE_KEY, state); // iOS のホーム画面アプリ対策の保険
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

export function signOut() {
  const token = getToken();
  clearToken();
  if (token) {
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }).catch(() => {});
  }
}
