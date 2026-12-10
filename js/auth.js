// Google OAuth 2.0 implicit フロー（リダイレクト方式）。ポップアップ・GIS は使わない。
import { CLIENT_ID, SCOPE } from './config.js';

const TOKEN_KEY = 'auth:token';
const STATE_KEY = 'auth:state';
const AUTO_KEY = 'auth:auto'; // 一度ログインに成功したら '1'。ログアウトで消す
const HINT_KEY = 'auth:hint'; // 前回ログインしたアカウントのメールアドレス（login_hint に使う）
const AUTO_AT_KEY = 'auth:autoAt'; // 最後に自動ログインを試した時刻（繰り返し防止）
const AUTO_RETRY_MS = 60 * 1000;

// prompt=none で画面を出せなかったときに Google が返すエラー。失敗扱いにせず、通常のログイン画面を出す
const SILENT_ERRORS = new Set([
  'interaction_required',
  'login_required',
  'consent_required',
  'account_selection_required',
]);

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
 * 自動ログイン（prompt=none）が通らなかったときは error を返さず silentFailed を返す。
 * @returns {{handled: boolean, error?: string, silentFailed?: boolean}}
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
    if (SILENT_ERRORS.has(params.get('error'))) return { handled: true, silentFailed: true };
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
  localStorage.setItem(AUTO_KEY, '1');
  localStorage.removeItem(AUTO_AT_KEY);
  rememberAccount(params.get('access_token'));
  return { handled: true };
}

/** 次回の自動ログインで login_hint に使うため、アカウントのメールアドレスを保存する（失敗しても無視） */
function rememberAccount(token) {
  fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { Authorization: `Bearer ${token}` },
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((j) => {
      const email = j && j.user && j.user.emailAddress;
      if (email) localStorage.setItem(HINT_KEY, email);
    })
    .catch(() => {});
}

/**
 * ボタンを押さずに自動ログインしてよいか。
 * 前にログインに成功していて、ログアウトしておらず、直前（1 分以内）に自動ログインを試していないとき true。
 */
export function canAutoSignIn() {
  // この機能を入れる前からログインしていた端末（auth:auto がなくトークンだけ残っている）も対象にする
  if (localStorage.getItem(AUTO_KEY) !== '1' && !localStorage.getItem(TOKEN_KEY)) return false;
  const last = parseInt(localStorage.getItem(AUTO_AT_KEY) || '0', 10);
  return !(Date.now() - last < AUTO_RETRY_MS);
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

/**
 * ログイン（リダイレクト開始）。呼ぶ前に未保存内容を下書き保存する。
 * silent: true なら prompt=none で、Google の画面を出さずに戻ってくる自動ログインを試す。
 */
export function signIn({ silent = false } = {}) {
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
  const hint = localStorage.getItem(HINT_KEY);
  if (hint) params.set('login_hint', hint);
  if (silent) {
    params.set('prompt', 'none');
    localStorage.setItem(AUTO_AT_KEY, String(Date.now()));
  }
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

export function signOut() {
  const token = getToken();
  clearToken();
  localStorage.removeItem(AUTO_KEY);
  localStorage.removeItem(HINT_KEY);
  localStorage.removeItem(AUTO_AT_KEY);
  if (token) {
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }).catch(() => {});
  }
}
