// PDF 書き出し（印刷）の補助。DOM には読み込み時に触れない（node のテストから import する）。

/** 印刷ダイアログの保存名（document.title）に使う文字列。末尾の .md を取り、ファイル名に使えない文字を _ にする */
export function pdfTitle(name) {
  const base = String(name ?? '')
    .replace(/\.md$/i, '')
    .replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]/g, '_')
    .trim();
  return base || 'ノート';
}

/**
 * root 内の src のある img が、すべて読み込み完了（失敗も含む）になるまで待つ。
 * 全部そろえば true、時間切れなら false（どちらでも解決する）
 */
export function waitForImages(root, timeoutMs = 15000) {
  const pending = [...root.querySelectorAll('img[src]')].filter((img) => !img.complete);
  if (!pending.length) return Promise.resolve(true);
  return new Promise((resolve) => {
    let left = pending.length;
    const cleanups = [];
    let timer = null;
    const finish = (ok) => {
      clearTimeout(timer);
      cleanups.forEach((f) => f());
      resolve(ok);
    };
    for (const img of pending) {
      const done = () => {
        img.removeEventListener('load', done);
        img.removeEventListener('error', done);
        if (--left === 0) finish(true);
      };
      img.addEventListener('load', done);
      img.addEventListener('error', done);
      cleanups.push(() => {
        img.removeEventListener('load', done);
        img.removeEventListener('error', done);
      });
    }
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

// 書き出し前のタイトル。戻す処理が残っている間（restoreTitle が non-null）は上書きしない（続けて2回書き出しても元に戻せる）
let savedTitle = null;
let restoreListening = false;

function restoreTitle() {
  if (restoreListening) {
    document.removeEventListener('pointerdown', restoreTitle, true);
    document.removeEventListener('keydown', restoreTitle, true);
    restoreListening = false;
  }
  if (savedTitle !== null) {
    document.title = savedTitle;
    savedTitle = null;
  }
}

/**
 * document.title を title にして window.print() を呼ぶ（保存時のファイル名になる）。
 * iOS では afterprint がダイアログを閉じる前に発火するため、afterprint では戻さず、
 * 印刷のあと最初の pointerdown / keydown で元のタイトルに戻す。
 * beforeprint が発火したら true、print が無い・例外・2秒たっても発火しないなら false で解決する。
 * window.print() は呼び出し時に同期的に実行する（ユーザー操作の有効期間を保つため）
 */
export function printPage(title) {
  return new Promise((resolve) => {
    let fired = false;
    let timer = null;
    const onBefore = () => {
      fired = true;
    };
    const finish = (ok) => {
      clearTimeout(timer);
      window.removeEventListener('beforeprint', onBefore);
      resolve(ok);
    };
    if (savedTitle === null) savedTitle = document.title;
    document.title = title;
    window.addEventListener('beforeprint', onBefore);
    try {
      if (typeof window.print !== 'function') throw new Error('print が使えません');
      window.print();
    } catch {
      restoreTitle();
      finish(false);
      return;
    }
    if (!restoreListening) {
      restoreListening = true;
      document.addEventListener('pointerdown', restoreTitle, true);
      document.addEventListener('keydown', restoreTitle, true);
    }
    if (fired) {
      finish(true);
      return;
    }
    // iOS などは print() がすぐ戻り、beforeprint はあとから発火する
    const onLate = () => finish(true);
    window.addEventListener('beforeprint', onLate, { once: true });
    timer = setTimeout(() => {
      window.removeEventListener('beforeprint', onLate);
      finish(false);
    }, 2000);
  });
}
