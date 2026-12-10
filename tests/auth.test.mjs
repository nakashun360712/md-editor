// auth.js の自動ログインの判定（ブラウザの API は最小限のスタブで置き換える）
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}

globalThis.localStorage = makeStorage();
globalThis.sessionStorage = makeStorage();
const assigned = [];
globalThis.location = {
  origin: 'https://example.com',
  pathname: '/md-editor/',
  search: '',
  hash: '',
  assign: (url) => assigned.push(url),
};
globalThis.history = { replaceState: () => {} };
globalThis.fetch = async () => ({ ok: true, json: async () => ({ user: { emailAddress: 'me@example.com' } }) });

const auth = await import('../js/auth.js');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  assigned.length = 0;
  location.hash = '';
});

function returnFromGoogle(params) {
  const state = sessionStorage.getItem('auth:state');
  location.hash = '#' + new URLSearchParams({ state, ...params });
  return auth.handleRedirect();
}

test('初めての端末では自動ログインしない', () => {
  assert.equal(auth.canAutoSignIn(), false);
});

test('ログインに成功したら自動ログインの対象になり、メールアドレスを login_hint に使う', async () => {
  auth.signIn();
  const r = returnFromGoogle({ access_token: 'tok', expires_in: '3600' });
  assert.deepEqual(r, { handled: true });
  assert.equal(auth.getToken(), 'tok');
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(auth.canAutoSignIn(), true);

  auth.signIn({ silent: true });
  const url = new URL(assigned.at(-1));
  assert.equal(url.searchParams.get('prompt'), 'none');
  assert.equal(url.searchParams.get('login_hint'), 'me@example.com');
});

test('自動ログインを試した直後は、もう一度は試さない', () => {
  localStorage.setItem('auth:auto', '1');
  auth.signIn({ silent: true });
  assert.equal(auth.canAutoSignIn(), false);
});

test('prompt=none が通らなかったらエラーではなく silentFailed を返す', () => {
  auth.signIn({ silent: true });
  assert.deepEqual(returnFromGoogle({ error: 'interaction_required' }), { handled: true, silentFailed: true });
});

test('その他のエラーはエラーとして返す', () => {
  auth.signIn();
  const r = returnFromGoogle({ error: 'access_denied' });
  assert.match(r.error, /access_denied/);
});

test('この機能より前のログインでトークンだけ残っている端末も対象にする', () => {
  localStorage.setItem('auth:token', JSON.stringify({ token: 'old', expiresAt: 0 }));
  assert.equal(auth.canAutoSignIn(), true);
});

test('ログアウトしたら自動ログインしない', () => {
  localStorage.setItem('auth:auto', '1');
  localStorage.setItem('auth:hint', 'me@example.com');
  auth.signOut();
  assert.equal(auth.canAutoSignIn(), false);
  auth.signIn();
  assert.equal(new URL(assigned.at(-1)).searchParams.get('login_hint'), null);
});
