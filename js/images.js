// 画像の貼り付け / 選択 / ドロップ → 縮小 → attachments へアップロード → Markdown 挿入。
import { pastedImageName } from './md-utils.js';
import { buildImageLink } from './links.js';
import { toast } from './ui.js';

const MAX_DIM = 2000;
const MAX_BYTES = 2 * 1024 * 1024;
const placeholderFor = () => `![アップロード中…#${Math.random().toString(36).slice(2, 10)}]()`;

const EXT_BY_TYPE = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

function extOf(file) {
  if (EXT_BY_TYPE[file.type]) return EXT_BY_TYPE[file.type];
  const m = /\.([a-z0-9]+)$/i.exec(file.name || '');
  return m ? m[1].toLowerCase() : 'png';
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像の変換に失敗しました'))), type, quality);
  });
}

/**
 * 縮小が必要なら縮小する。
 * 長辺 2000px 超 または 2MB 超 → 長辺 2000px 以下の JPEG（品質 0.85）。
 * GIF と、小さい画像はそのまま。
 * @returns {Promise<{blob: Blob, ext: string}>}
 */
export async function prepareImage(file) {
  const ext = extOf(file);
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return { blob: file, ext };

  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // デコードできない形式（HEIC など）は、小さければそのままアップロードする
    if (file.size <= MAX_BYTES) return { blob: file, ext };
    throw new Error('この画像形式は縮小できません');
  }
  try {
    const longSide = Math.max(bitmap.width, bitmap.height);
    if (longSide <= MAX_DIM && file.size <= MAX_BYTES) return { blob: file, ext };
    const scale = Math.min(1, MAX_DIM / longSide);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // JPEG は透過できないので白地にする
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.85);
    return { blob, ext: 'jpg' };
  } finally {
    if (bitmap.close) bitmap.close();
  }
}

/**
 * @param {object} o
 * @param {object} o.drive
 * @param {() => ({docId: string, parentId: string} | null)} o.getTarget 現在のノートの情報
 * @param {object} o.api エディタ操作 {insertAtCursor(text), replaceFirst(from, to) -> bool, trackUpload(docId, promise)}
 * @param {(target) => Promise<{rootId: string, noteFolderSegs: string[], plan: {folderSegs: string[], markdown: boolean}}>} o.getPlan
 *   保存先フォルダ（ルートからのパス）と挿入形式。`.obsidian/app.json` に従う（§12.5）
 * @param {(segs: string[]) => (string | null)} [o.findFolderId] 索引からフォルダ ID を引く（任意）
 * @param {(file) => void} [o.onUploaded] 作成したフォルダ・アップロードしたファイルの通知（索引の更新用）
 */
export function createImageInserter({ drive, getTarget, api, getPlan, findFolderId, onUploaded }) {
  const reserved = new Map(); // 保存先フォルダ ID -> Set(予約済みの名前)

  /** ルートから folderSegs をたどり、無いフォルダは作る。フォルダ ID を返す */
  async function ensureFolder(rootId, folderSegs) {
    if (!folderSegs.length) return rootId;
    const known = findFolderId && findFolderId(folderSegs);
    if (known) return known;
    let cur = rootId;
    for (const seg of folderSegs) {
      const found = await drive.findChild(cur, seg, { folder: true });
      if (found) {
        cur = found.id;
      } else {
        const created = await drive.createFolder(cur, seg);
        if (onUploaded) onUploaded(created);
        cur = created.id;
      }
    }
    return cur;
  }

  async function insertFiles(fileList) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|heif)$/i.test(f.name || ''));
    if (!files.length) return;
    const target = getTarget();
    if (!target) {
      toast('ノートを開いてから画像を追加してください', { error: true });
      return;
    }
    // ファイルごとに固有の仮文字列を使い、アップロードを始めたノートの中だけを書き換える
    const placeholders = files.map(() => placeholderFor());
    api.insertAtCursor(placeholders.join('\n'));
    const inSameDoc = () => {
      const current = getTarget();
      return !!current && current.docId === target.docId;
    };
    const swap = (from, to) => (inSameDoc() ? api.replaceFirst(from, to) : false);

    const work = (async () => {
      let attId = null;
      let planInfo = null;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const placeholder = placeholders[i];
        try {
          const { blob, ext } = await prepareImage(file);
          if (!planInfo) planInfo = await getPlan(target);
          if (!attId) attId = await ensureFolder(planInfo.rootId, planInfo.plan.folderSegs);
          const existing = new Set((await drive.listChildren(attId)).map((c) => c.name));
          const used = reserved.get(attId) || new Set();
          reserved.set(attId, used);
          const name = pastedImageName(new Date(), ext, new Set([...existing, ...used]));
          used.add(name);
          const uploaded = await drive.uploadBlob(attId, name, blob);
          if (onUploaded) onUploaded(uploaded);
          if (!swap(placeholder, buildImageLink(planInfo.plan, name, planInfo.noteFolderSegs))) {
            toast(`画像を保存しました（ノートに挿入できませんでした）: ${name}`, { error: true });
          }
        } catch (e) {
          swap(placeholder, '');
          toast(`画像のアップロードに失敗しました: ${e.message}`, { error: true });
        }
      }
    })();
    // ノートを切り替える前に、エディタがこの完了を待てるようにする
    if (api.trackUpload) api.trackUpload(target.docId, work);
    await work;
  }

  return { insertFiles };
}
