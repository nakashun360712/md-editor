# md-editor 仕様書（v1）

Google Drive 上のフォルダにある Markdown ファイルを、Mac のブラウザと iPhone の Safari（ホーム画面に追加した PWA）から編集する Web アプリ。データは Google Drive にのみ置く。サーバーは持たない（静的ファイルだけで動く）。GitHub Pages で公開する。

## 1. 技術方針

- **ビルド工程なし**。素の HTML / CSS / JavaScript（ES modules）。`npm install` を前提にしない。
- 外部ライブラリは CDN（jsDelivr）から **バージョンを固定して** ES module として読み込む。
  - `marked`（Markdown → HTML）
  - `dompurify`（HTML のサニタイズ）
  - これ以外のライブラリは使わない。
- 対象ブラウザ：Mac の Chrome / Safari 最新版、iOS Safari 17 以降。
- Service Worker は**入れない**（オフライン対応は v1 の範囲外。古いキャッシュが残る問題を避ける）。
- 文字列・UI 表示はすべて日本語。

## 2. ファイル構成

```
index.html
manifest.webmanifest
icons/icon.svg, icons/icon-192.png, icons/icon-512.png, icons/apple-touch-icon.png (180x180)
css/style.css
js/config.js          … CLIENT_ID など設定（プレースホルダ入り）
js/app.js             … 起動・画面全体の状態管理・イベント
js/auth.js            … OAuth（リダイレクト方式）とトークン管理
js/drive.js           … Google Drive API ラッパー（本番）
js/mock-drive.js      … drive.js と同じインターフェースのメモリ内モック（デモモード用）
js/tree.js            … サイドバーのフォルダツリー
js/editor.js          … テキストエリア編集・ツールバー・リスト継続・自動保存
js/preview.js         … プレビュー描画・チェックボックス操作・画像表示
js/images.js          … 画像の貼り付け/選択 → 縮小 → アップロード
js/md-utils.js        … DOM に依存しない純粋関数（テスト対象）
js/ui.js              … モーダル（入力・確認）、トースト
tests/md-utils.test.mjs … `node --test tests/` で実行
docs/SETUP.md         … Google Cloud と GitHub Pages の設定手順（日本語、ユーザー向け）
```

PNG アイコンは SVG から生成してよい（macOS の `sips` や `qlmanage`、または Python 標準ライブラリだけで書いた PNG 生成など、追加インストール不要な方法で）。デザインはシンプルな単色背景＋白い「M↓」程度でよい。

## 3. 認証（js/auth.js）

Google の **OAuth 2.0 クライアントサイド（implicit）フローをリダイレクトで** 使う。ポップアップは iOS のホーム画面アプリで不安定なので使わない。GIS ライブラリも使わない。

- 認可 URL：`https://accounts.google.com/o/oauth2/v2/auth`
  - `client_id` = config.CLIENT_ID
  - `redirect_uri` = アプリの URL（`location.origin + location.pathname`。末尾 `index.html` は除いて正規化する）
  - `response_type=token`
  - `scope=https://www.googleapis.com/auth/drive`
  - `include_granted_scopes=true`
  - `state` = ランダム文字列（sessionStorage に保存し、戻ってきたときに照合）
- 戻ってきたら `location.hash` から `access_token` と `expires_in` を取り出し、localStorage に `{token, expiresAt}` で保存し、`history.replaceState` で hash を消す。`error` が返ったらエラー表示。
- `getToken()`：有効期限の 60 秒前を過ぎていたら null。
- `signIn()`：リダイレクトを開始する。**呼ぶ前に必ず editor の未保存内容を下書きとして保存する**（§6.4）。
- `signOut()`：保存したトークンを消し、`https://oauth2.googleapis.com/revoke?token=...` に POST（失敗は無視）。
- Drive API が 401 を返したら、トークンを消して「再ログインが必要です」のバナーを出し、ボタンで `signIn()`。自動でリダイレクトはしない（入力中の操作を邪魔しないため）。
- CLIENT_ID がプレースホルダのままなら、ログイン画面に「docs/SETUP.md の手順で CLIENT_ID を設定してください」と表示し、デモモードへのリンクを出す。

## 4. Drive API ラッパー（js/drive.js）

`fetch` で REST v3 を直接呼ぶ。全リクエストに `Authorization: Bearer <token>`。`supportsAllDrives=true` は不要（マイドライブのみ対象）。エラー時は `DriveError{status, message}` を投げる。

インターフェース（mock-drive.js も同じものを実装する）：

| 関数 | 内容 |
|---|---|
| `listChildren(folderId)` | `q = '<id>' in parents and trashed = false`、`fields=nextPageToken, files(id,name,mimeType,modifiedTime,version,parents)`、`pageSize=1000`、ページングを全部たどる。フォルダ→名前順（`localeCompare(…, 'ja', {numeric:true})`）で返す |
| `getMetadata(id)` | `fields=id,name,mimeType,modifiedTime,version,parents` |
| `readText(id)` | `GET files/{id}?alt=media` → UTF-8 テキスト |
| `readBlob(id)` | 同上 → Blob（画像表示用） |
| `updateText(id, text)` | `PATCH https://www.googleapis.com/upload/drive/v3/files/{id}?uploadType=media&fields=id,version,modifiedTime`、`Content-Type: text/markdown; charset=UTF-8`。返り値のメタデータを返す |
| `createText(parentId, name, text)` | multipart アップロード（`uploadType=multipart`）、mimeType `text/markdown` |
| `createFolder(parentId, name)` | mimeType `application/vnd.google-apps.folder` |
| `uploadBlob(parentId, name, blob)` | multipart アップロード、mimeType は blob.type |
| `rename(id, newName)` | `PATCH files/{id}` body `{name}` |
| `trash(id)` | `PATCH files/{id}` body `{trashed:true}`（完全削除はしない） |
| `findChild(parentId, name, {folder})` | 名前の完全一致で子を1件探す（`name = '…'` のシングルクォートとバックスラッシュはエスケープ）。無ければ null |
| `search(text)` | `q = fullText contains '…' and trashed = false and name contains '.md'`、最大50件 |
| `getRootFolder()` | `files/root` のメタデータ（マイドライブ） |

- `version` は Drive のファイルが変更されるたびに増える整数（文字列で返る）。競合検出に使う。

## 5. 画面構成

### 5.1 初回：ルートフォルダの選択
- ログイン後、ルートフォルダ（vault に相当）が未設定ならフォルダ選択画面を出す。マイドライブから階層をたどってフォルダを選ぶ。選んだ `{id, name}` を localStorage に保存。
- 設定メニュー（サイドバー下部の歯車）から「ルートフォルダを変更」「ログアウト」ができる。

### 5.2 レイアウト
- **幅 768px 以上**：左にサイドバー（ツリー、幅 260px）、右にエディタ。サイドバーは開閉できる。
- **幅 768px 未満（iPhone）**：エディタが全画面。左上のボタンでサイドバーがドロワーとして重なって開く。ファイルを開くとドロワーは閉じる。
- `viewport-fit=cover` と `env(safe-area-inset-*)` でノッチ・ホームバーを避ける。`apple-mobile-web-app-capable` 等の meta を入れる。
- iOS で入力欄にフォーカスしたときズームしないよう、textarea / input のフォントサイズは 16px 以上。
- ライト / ダークは `prefers-color-scheme` に従う。

### 5.3 サイドバー（js/tree.js）
- ルートフォルダ以下をツリー表示。フォルダは開いたときに `listChildren` で遅延読み込みし、結果をキャッシュ。
- 表示するのはフォルダと、名前が `.md` で終わるファイルだけ。`.` で始まる名前と `attachments` フォルダは隠す（設定で切り替え不要、固定でよい）。
- 上部に：新規ノート、新規フォルダ、再読み込み、検索ボックス。
- 新規ノート・新規フォルダは「いま選んでいるフォルダ」（最後にクリックしたフォルダ、または開いているノートのフォルダ、なければルート）に作る。名前は独自モーダルで入力（`window.prompt` は使わない）。ノート名に `.md` がなければ付ける。同名があればエラー表示。
- 各項目の「…」メニュー（iPhone でも押せる大きさ）：名前を変更、削除（確認モーダル → ゴミ箱へ）。
- 開いているノートを強調表示。
- 検索：入力して Enter で `drive.search` を呼ぶ。結果のうちルートフォルダ配下のものだけを、親をたどって判定して表示（親 ID → メタデータのキャッシュを使い、たどるのは最大20階層）。結果をクリックで開く。検索欄を空にするとツリーに戻る。

### 5.4 エディタ（js/editor.js）
- ヘッダー：ドロワー開閉ボタン、ファイル名（タップで名前変更）、保存状態の表示（「保存済み」「保存中…」「未保存」「保存エラー」）、編集/プレビュー切り替え、（幅 1100px 以上のときだけ）左右分割表示の切り替え。
- 本文は `<textarea>`（等幅でなくてよい、行間ゆったり、`spellcheck=false`、`autocapitalize=off`、`autocorrect=off`）。
- ツールバー（エディタ上部、iPhone でも押しやすい大きさ）：
  - チェックボックス：カーソル行を `- [ ] ` に変換。すでにタスク行なら `[ ]` ↔ `[x]` を切り替え。普通のリスト行 `- ` ならタスク行に変える。
  - 箇条書き、見出し（`# ` を行頭に付け外し）、太字（選択範囲を `**` で囲む）
  - 画像挿入（ファイル選択ダイアログ。`accept="image/*"`。iPhone では写真ライブラリ/カメラが選べる）
- **リストの継続**：Enter で、カーソル行が `- `、`* `、`1. `、`- [ ] `、`- [x] `（インデント付きも）で始まっていれば、次の行に同じ記号を付ける（番号は +1、チェックは常に `[ ]`）。記号だけの空の行で Enter を押したら、その記号を消してリストを終える。IME 変換中（`event.isComposing` または keyCode 229）は何もしない。
- Tab / Shift+Tab：リスト行ならインデントを2スペース増減。それ以外は既定動作。
- ショートカット（Mac）：Cmd+S 即保存、Cmd+B 太字、Cmd+Enter チェックボックス切り替え、Cmd+E 編集/プレビュー切り替え。
- 自動保存：最後の入力から 1.5 秒後に保存。保存中にさらに入力があれば、保存完了後にもう一度保存する。ページを離れる / 非表示になる（`visibilitychange` → hidden、`pagehide`）ときは即保存を試み、下書きも保存。
- ノートを切り替えるときは、未保存なら先に保存してから切り替える。

### 5.5 プレビュー（js/preview.js）
- `marked`（GFM 有効）→ `DOMPurify` で描画。
- **タスクリストのチェックボックスはクリック可能**。押したら、ソースの何番目のタスク行かを数えて、`md-utils` の関数でその行の `[ ]`/`[x]` を反転し、エディタの内容を更新して自動保存を走らせる。（コードブロック内の `- [ ]` は数えないこと。marked のトークン順と一致させる方法でもよい。）
- 画像：
  - `![alt](相対パス)` は、ノートのあるフォルダから相対パスをたどって Drive のファイル ID を探し（`findChild` を階層ごと、`..` も対応、URL エンコードは decode する）、`readBlob` → `URL.createObjectURL` で表示。結果は パス→objectURL でキャッシュ。
  - Obsidian 形式 `![[ファイル名.png]]` も表示する：ノートのフォルダ → そのフォルダの `attachments` → ルートフォルダ → ルートの `attachments` の順に `findChild` で探す。プレビュー描画前に `![[x]]` を `![](x)` 相当に変換して扱ってよい（ソースは書き換えない）。`|幅` 付き（`![[a.png|300]]`）は幅として使う。
  - `http(s)://` の画像はそのまま表示。
  - 見つからなければ「画像が見つかりません: パス」と表示。
- 普通の `[[ノート名]]` は、リンク風の表示にして、押したらその名前の `.md` をルート配下から探して開く（`findChild` で同じフォルダ → `drive.search` 不要、`files.list` で `name = 'ノート名.md'` を検索し、ルート配下のものを開く）。見つからなければトースト。
- 外部リンクは `target=_blank rel=noopener`。

### 5.6 画像の追加（js/images.js）
- 入口：ツールバーの画像ボタン、textarea への貼り付け（`clipboardData.files`）、ドラッグ＆ドロップ（Mac）。
- 保存先：**ノートと同じフォルダの `attachments` フォルダ**（無ければ作る）。
- ファイル名：`Pasted image YYYYMMDDHHmmss.<ext>`（Obsidian と同じ形式。同じ秒に複数なら `-1`, `-2` を付ける）。
- 縮小：長辺 2000px を超える、または 2MB を超える画像は、canvas で長辺 2000px 以下に縮小して JPEG（品質 0.85）にする。PNG で小さいもの（スクショ等）はそのまま。GIF はそのまま。
- アップロード中はカーソル位置に `![アップロード中…]()` を仮挿入し、完了したら `![](attachments/Pasted%20image%20….png)` に置き換える（スペースは `%20` にエンコード）。失敗したら仮挿入を消してトースト。

## 6. 保存と競合（重要）

### 6.1 読み込み
ノートを開くとき `getMetadata` と `readText` を呼び、`baseVersion = metadata.version` と内容を保持。

### 6.2 保存
1. `getMetadata` で現在の `version` を取得。
2. `baseVersion` と同じなら `updateText`。返ってきた `version` を新しい `baseVersion` にする。
3. 違う（Mac の Finder や Claude など別の所で変更された）なら保存を止め、競合モーダルを出す：
   - 「Drive の内容を読み込む（自分の変更を破棄）」
   - 「自分の内容で上書き」
   - 「自分の内容を別ファイルとして保存」（`元の名前 (競合 YYYY-MM-DD HHmm).md` を同じフォルダに作る）
   競合を解決するまで自動保存は止める。

### 6.3 開いている間の外部変更
ウィンドウにフォーカスが戻ったとき（`visibilitychange` → visible / `focus`）、開いているノートの `version` を確認し、未編集で `version` が進んでいれば黙って再読み込み。編集中なら §6.2 の競合扱い（次の保存時に検出される）でよい。

### 6.4 下書き（データを失わないため）
- 入力のたびに（debounce 300ms）localStorage の `draft:<fileId>` に `{text, baseVersion, savedAt}` を保存。保存に成功したら消す。
- ノートを開くとき `draft:<fileId>` があり、内容が Drive と違えば：
  - Drive の `version` が `draft.baseVersion` と同じ → 下書きを復元して保存（トースト「未保存の変更を復元しました」）。
  - 違う → 競合モーダル（§6.2 の3択）。
- 再ログインのリダイレクト前、ページ離脱時にも下書きを保存。
- 起動時、最後に開いていたノート（localStorage `lastFileId`）を開き直す。

## 7. md-utils.js（純粋関数、テストを書く）

最低限これらを export し、`tests/md-utils.test.mjs`（`node:test` と `node:assert`）でテストする：

- `continueList(lineText)` → 次の行に付ける接頭辞、または「リストを終える」ことを表す値、または null
- `toggleTaskAtLine(lineText)` / `toTaskLine(lineText)`（ツールバーのチェックボックス動作）
- `toggleNthTask(source, n)` → n 番目（0 始まり）のタスクを反転した新しいソース（フェンスコードブロック ``` / ~~~ 内は除外）
- `indentLine(lineText, delta)`
- `resolveRelativePath(baseSegments, relPath)` → セグメント配列（`.`、`..`、URL デコード、先頭 `/` はルート基準）
- `parseObsidianEmbed(text)` → `![[a.png|300]]` を `{name, width}` に
- `pastedImageName(date, ext, existingNames)`
- `conflictFileName(name, date)`

## 8. デモモード（js/mock-drive.js）

- URL に `?demo=1` を付けると、ログインせずに mock-drive を使って全画面が動く。
- mock-drive はメモリ上に、ルート「デモ」フォルダ・サブフォルダ・いくつかのノート（タスクリスト、画像埋め込み、`[[リンク]]`、コードブロック内の `- [ ]` を含む）・小さな画像（data URL から作った Blob）を持つ。
- `version` も本物と同じく変更ごとに増やす。競合を試せるように、`window.__mockDrive.touch(fileId)` で外部変更を模擬できるようにする。
- 内容はリロードで消えてよい。

## 9. docs/SETUP.md（ユーザー向け、日本語）

手順を番号付きで具体的に書く：
1. Google Cloud Console でプロジェクトを作る
2. Google Drive API を有効にする
3. OAuth 同意画面（Google Auth Platform）：外部、アプリ名、自分のメールをテストユーザーに追加、スコープ `.../auth/drive`
4. OAuth クライアント ID（ウェブアプリケーション）を作る。「承認済みの JavaScript 生成元」と「承認済みのリダイレクト URI」に、`http://localhost:8080` / `http://localhost:8080/` と `https://<GitHubユーザー名>.github.io` / `https://<GitHubユーザー名>.github.io/md-editor/` を登録
5. `js/config.js` に CLIENT_ID を書く（CLIENT_ID は秘密情報ではないので公開リポジトリに入れてよいことも書く）
6. ローカルで試す：`python3 -m http.server 8080` → `http://localhost:8080/`
7. GitHub Pages で公開する（リポジトリ Settings → Pages → main ブランチ / root）
8. iPhone：Safari で開く → 共有 → ホーム画面に追加
9. 注意：テストモードでは約7日ごとに再同意が要ること、アクセストークンは1時間で切れて再ログインが要ること（ログイン済みなら自動で戻ってくる）

## 10. 範囲外（v1 ではやらない）

オフライン編集、Service Worker、ライブプレビュー（Obsidian の Live Preview 相当）、数式、バックリンク、タグ、共有ドライブ、複数アカウント。
