// Google Drive REST v3 の薄いラッパー（本番用）。mock-drive.js と同じインターフェース。
import { getToken, clearToken } from './auth.js';
import { FOLDER_MIME, sortEntries } from './md-utils.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const META_FIELDS = 'id,name,mimeType,modifiedTime,version,parents,headRevisionId,trashed,shortcutDetails';

export class DriveError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DriveError';
    this.status = status;
  }
}

let authErrorHandler = null;

/** 401 になったときに呼ばれるコールバック（バナー表示用）を登録する */
export function setAuthErrorHandler(fn) {
  authErrorHandler = fn;
}

function authFailed() {
  clearToken();
  if (authErrorHandler) authErrorHandler();
  return new DriveError(401, '再ログインが必要です');
}

async function request(url, options = {}) {
  const token = getToken();
  if (!token) throw authFailed();
  let res;
  try {
    res = await fetch(url, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
    });
  } catch (e) {
    throw new DriveError(0, 'ネットワークに接続できません');
  }
  if (res.status === 401) throw authFailed();
  if (!res.ok) {
    let message = res.statusText;
    try {
      const j = await res.json();
      if (j.error && j.error.message) message = j.error.message;
    } catch {
      /* JSON でなければ statusText */
    }
    throw new DriveError(res.status, message);
  }
  return res;
}

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function jsonInit(method, body) {
  return { method, headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) };
}

export async function listChildren(folderId) {
  const all = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: `'${esc(folderId)}' in parents and trashed = false`,
      fields: `nextPageToken, files(${META_FIELDS})`,
      pageSize: '1000',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await request(`${API}/files?${params}`);
    const j = await res.json();
    all.push(...(j.files || []));
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return sortEntries(all);
}

export async function getMetadata(id) {
  const res = await request(`${API}/files/${encodeURIComponent(id)}?fields=${META_FIELDS}`);
  return res.json();
}

export async function readText(id) {
  const res = await request(`${API}/files/${encodeURIComponent(id)}?alt=media`);
  return res.text();
}

/** 過去の版の本文（三方向マージの共通の祖先を取るため）。取れなければ DriveError（404 など） */
export async function readRevisionText(id, revId) {
  const res = await request(`${API}/files/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revId)}?alt=media`);
  return res.text();
}

export async function readBlob(id) {
  const res = await request(`${API}/files/${encodeURIComponent(id)}?alt=media`);
  return res.blob();
}

/**
 * keepalive: true はページを閉じる直前の最終保存用（ブラウザ側の上限は約 64KB。呼び出し側で本文サイズを確認する）
 * mimeType: ノート以外のテキスト（`.obsidian/bookmarks.json` など）を書くとき
 */
export async function updateText(id, text, { keepalive = false, mimeType = 'text/markdown' } = {}) {
  const init = { method: 'PATCH', headers: { 'Content-Type': `${mimeType}; charset=UTF-8` }, body: text };
  if (keepalive) init.keepalive = true;
  const res = await request(
    `${UPLOAD}/files/${encodeURIComponent(id)}?uploadType=media&fields=${META_FIELDS}`,
    init,
  );
  return res.json();
}

async function multipartCreate(parentId, name, mimeType, content) {
  return multipartUpload({ name, parents: [parentId], mimeType }, mimeType, content, META_FIELDS);
}

/** メタデータ（JSON）と本文を multipart で送って作る。bodyType は本文の Content-Type */
async function multipartUpload(metaObj, bodyType, content, fields) {
  const boundary = `----mdeditor${Math.random().toString(36).slice(2)}`;
  const meta = JSON.stringify(metaObj);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`,
    `--${boundary}\r\nContent-Type: ${bodyType}\r\n\r\n`,
    content,
    `\r\n--${boundary}--`,
  ]);
  const res = await request(`${UPLOAD}/files?uploadType=multipart&fields=${fields}`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  return res.json();
}

export function createText(parentId, name, text, mimeType = 'text/markdown') {
  return multipartCreate(parentId, name, mimeType, text);
}

export async function createFolder(parentId, name) {
  const res = await request(
    `${API}/files?fields=${META_FIELDS}`,
    jsonInit('POST', { name, parents: [parentId], mimeType: FOLDER_MIME }),
  );
  return res.json();
}

export function uploadBlob(parentId, name, blob) {
  return multipartCreate(parentId, name, blob.type || 'application/octet-stream', blob);
}

export async function rename(id, newName) {
  const res = await request(
    `${API}/files/${encodeURIComponent(id)}?fields=${META_FIELDS}`,
    jsonInit('PATCH', { name: newName }),
  );
  return res.json();
}

export async function trash(id) {
  const res = await request(
    `${API}/files/${encodeURIComponent(id)}?fields=id`,
    jsonInit('PATCH', { trashed: true }),
  );
  return res.json();
}

export async function findChild(parentId, name, { folder = false } = {}) {
  let q = `'${esc(parentId)}' in parents and name = '${esc(name)}' and trashed = false`;
  q += folder ? ` and mimeType = '${FOLDER_MIME}'` : ` and mimeType != '${FOLDER_MIME}'`;
  const params = new URLSearchParams({ q, fields: `files(${META_FIELDS})`, pageSize: '1' });
  const res = await request(`${API}/files?${params}`);
  const j = await res.json();
  return (j.files && j.files[0]) || null;
}

/** 名前の完全一致でドライブ全体から探す（[[ノート名]] 用） */
export async function findByName(name) {
  const params = new URLSearchParams({
    q: `name = '${esc(name)}' and trashed = false and mimeType != '${FOLDER_MIME}'`,
    fields: `files(${META_FIELDS})`,
    pageSize: '50',
  });
  const res = await request(`${API}/files?${params}`);
  const j = await res.json();
  return j.files || [];
}

const MANY_NAMES_CHUNK = 30;

/**
 * 名前の完全一致で、ドライブ全体からまとめて探す（vault の外のファイルへのリンク用。§13）。
 * 1回あたり最大 30 名前を1つの files.list で問い合わせ、超えたら分割する。フォルダとゴミ箱のファイルは除く。
 * 名前の比較は NFC 正規化（Mac 由来の NFD の名前も拾うため、問い合わせには NFD の綴りも加える）。
 * @param {string[]} names
 * @returns {Promise<Map<string, object[]>>} NFC 正規化した名前 -> エントリの配列（見つからなければ空配列）
 */
export async function findManyByName(names) {
  const keys = [...new Set(names.map((n) => String(n).normalize('NFC')))];
  const result = new Map(keys.map((k) => [k, []]));
  for (let i = 0; i < keys.length; i += MANY_NAMES_CHUNK) {
    const chunk = keys.slice(i, i + MANY_NAMES_CHUNK);
    const spellings = new Set();
    for (const k of chunk) {
      spellings.add(k);
      spellings.add(k.normalize('NFD'));
    }
    const cond = [...spellings].map((n) => `name = '${esc(n)}'`).join(' or ');
    let pageToken = '';
    do {
      const params = new URLSearchParams({
        q: `(${cond}) and trashed = false and mimeType != '${FOLDER_MIME}'`,
        fields: `nextPageToken, files(${META_FIELDS})`,
        pageSize: '1000',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const res = await request(`${API}/files?${params}`);
      const j = await res.json();
      for (const f of j.files || []) {
        const list = result.get(String(f.name).normalize('NFC'));
        if (list) list.push(f);
      }
      pageToken = j.nextPageToken || '';
    } while (pageToken);
  }
  return result;
}

/** 本文検索。.md だけに絞るのは呼び出し側（isVisibleEntry） */
export async function search(text) {
  const params = new URLSearchParams({
    q: `fullText contains '${esc(text)}' and trashed = false`,
    fields: `files(${META_FIELDS})`,
    pageSize: '50',
  });
  const res = await request(`${API}/files?${params}`);
  const j = await res.json();
  return j.files || [];
}

export async function getRootFolder() {
  const res = await request(`${API}/files/root?fields=${META_FIELDS}`);
  return res.json();
}

/** Drive のビューア URL（PDF などノート以外のファイルを新しいタブで開く用） */
export function fileViewUrl(id) {
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
}

/** iframe 埋め込み用のプレビュー URL */
export function filePreviewUrl(id) {
  return `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`;
}

// ---- iOS の PDF 作成用の一時ファイル（§17.5）。マイドライブ直下に置き、appProperties の目印で見分ける ----
const TEMP_KEY = 'mdEditorTemp';

/** HTML から一時的な Google ドキュメントを作る（Drive が HTML を取り込んで変換する）。{id} を返す */
export function createTempDoc(name, html) {
  return multipartUpload(
    { name, mimeType: 'application/vnd.google-apps.document', appProperties: { [TEMP_KEY]: '1' } },
    'text/html; charset=UTF-8',
    html,
    'id',
  );
}

/** Google ドキュメントを PDF にして Blob で返す */
export async function exportDocPdf(id) {
  const res = await request(`${API}/files/${encodeURIComponent(id)}/export?mimeType=application/pdf`);
  return res.blob();
}

/**
 * 一時ファイルを完全に削除する（ゴミ箱には入れない）。
 * 誤って別のファイルを消さないよう、先に目印（appProperties.mdEditorTemp）を確かめ、無ければ DriveError で削除しない。
 * すでに無い（404）ときは成功扱い
 */
export async function deleteTempDoc(id) {
  const url = `${API}/files/${encodeURIComponent(id)}`;
  try {
    const res = await request(`${url}?fields=id,appProperties`);
    const j = await res.json();
    if (!j.appProperties || j.appProperties[TEMP_KEY] !== '1') {
      throw new DriveError(400, '一時ファイルの目印がないため削除しません');
    }
    await request(url, { method: 'DELETE' });
  } catch (e) {
    if (e instanceof DriveError && e.status === 404) return;
    throw e;
  }
}

/** 残っている一時ファイルの一覧（[{id, createdTime}]） */
export async function listTempDocs() {
  const params = new URLSearchParams({
    q: `appProperties has { key='${TEMP_KEY}' and value='1' } and trashed = false`,
    fields: 'files(id,createdTime)',
    pageSize: '100',
  });
  const res = await request(`${API}/files?${params}`);
  const j = await res.json();
  return j.files || [];
}
