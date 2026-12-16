// iOS のホーム画面アプリ用の PDF 作成（§17.5）。HTML を一時的な Google ドキュメントにして PDF へ変換し、一時ファイルを消す。
// DOM には読み込み時に触れない（node のテストから import する）。

const PENDING_KEY = 'pdfTempPending';
const STALE_MS = 10 * 60 * 1000; // 作成から10分以上たった一時ファイルだけを後始末の対象にする（別の端末で変換中のものを消さない）

/** 一時ファイルを消す。失敗したら1回だけ再試行する。消せたら true */
async function tryDelete(drive, id) {
  for (let i = 0; i < 2; i++) {
    try {
      await drive.deleteTempDoc(id);
      return true;
    } catch {
      /* 再試行する */
    }
  }
  return false;
}

/**
 * HTML を Drive で PDF に変換する。成功しても失敗しても一時ファイルを消す。
 * 消せなければフラグ（pdfTempPending）を残し、次の起動で cleanupTempDocs が消す。
 * export の失敗はそのまま投げる（削除の失敗で元のエラーを隠さない）。
 * createTempDoc が失敗したときもフラグは残す（応答だけ失われて、ファイルができていることがあるため）
 * @returns {Promise<{blob: Blob, cleaned: boolean}>}
 */
export async function convertHtmlToPdf({ drive, storage, title, html }) {
  const hadPending = !!storage.get(PENDING_KEY); // 前回の消し残しがあるときは、今回うまくいってもフラグを残す
  storage.set(PENDING_KEY, true);
  const { id } = await drive.createTempDoc(`md-editor の一時ファイル（自動で削除されます）${title}`, html);
  let blob = null;
  let failure = null;
  try {
    blob = await drive.exportDocPdf(id);
  } catch (e) {
    failure = e;
  }
  const cleaned = await tryDelete(drive, id);
  if (cleaned && !hadPending) storage.remove(PENDING_KEY);
  if (failure) throw failure;
  return { blob, cleaned };
}

/**
 * 前回消せなかった一時ファイルを消す（起動時に1回）。フラグがあるときだけ Drive に問い合わせる。
 * 作成から10分未満のものは消さない。10分未満のものや削除に失敗したものが残らなければフラグを消す。例外は投げない
 */
export async function cleanupTempDocs({ drive, storage, now = Date.now() }) {
  if (!storage.get(PENDING_KEY)) return;
  try {
    const files = await drive.listTempDocs();
    let remaining = false;
    for (const f of files) {
      const created = Date.parse(f.createdTime);
      if (!Number.isNaN(created) && now - created < STALE_MS) {
        remaining = true;
        continue;
      }
      try {
        await drive.deleteTempDoc(f.id);
      } catch {
        remaining = true;
      }
    }
    if (!remaining) storage.remove(PENDING_KEY);
  } catch {
    /* 次の起動でもう一度試す */
  }
}

/** ホーム画面アプリ（スタンドアロン）で開いた iPhone / iPad。印刷画面が開かないため Drive 方式を使う */
export function needsDrivePdf(nav = navigator) {
  return nav.standalone === true && nav.maxTouchPoints > 1;
}

/** タッチ端末（iPhone / iPad）か */
export function isTouchDevice(nav = navigator) {
  return nav.maxTouchPoints > 1;
}

/**
 * 共有シートで file を共有する。'shared' / 'cancelled'（AbortError）/ 'unsupported'。ほかの例外は投げる。
 * share はユーザー操作の有効期間内に呼ぶ必要があるため、前に await を挟まず同期的に呼ぶ
 */
export async function sharePdf(file, nav = navigator) {
  if (!(nav.canShare && nav.canShare({ files: [file] }))) return 'unsupported';
  try {
    await nav.share({ files: [file] });
    return 'shared';
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';
    throw e;
  }
}
