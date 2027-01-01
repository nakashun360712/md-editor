# Abasidian 仕様書（v1）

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
js/theme.js           … テーマの色と明るさ（§5.7）
js/daily.js           … デイリーノート（純粋関数 + Drive 接続。§11）
js/links.js           … Obsidian リンクの解析・解決・補完の並べ替え・添付フォルダの決定（純粋関数。§12）
js/vault-index.js     … vault 全体の索引と .obsidian/app.json の読み込み（§12.1, §12.5）
js/link-completion.js … エディタの `[[` / `#` 補完ポップアップ（§12.4, §15.5）
js/outside.js         … vault の外にあるファイルの検索とセッションキャッシュ（§13）
js/tabs.js            … 開いているノートのタブ（純粋関数 + 表示。§21）
js/shortcuts.js       … ドライブのショートカットをリンク先として扱う層（§18）
js/merge.js           … 行単位の差分・三方向マージ・カーソル位置の移動（純粋関数。§14）
js/tags.js            … タグと frontmatter の解析・補完の並べ替え（純粋関数。§15）
js/tag-index.js       … 全ノートのタグの索引（差分読み込みと localStorage のキャッシュ。§15.2）
js/tag-panel.js       … サイドバーのタグ一覧（§15.4）
js/bookmarks.js       … `.obsidian/bookmarks.json` の解析と変更（純粋関数。§16.1）
js/pins.js            … ピン留めの読み込みと Drive への書き込み（§16.2）
js/pin-panel.js       … サイドバーのピン留め欄（§16.3）
js/print.js           … PDF 書き出し（印刷）の補助：保存名の決定・画像の読み込み待ち・print の呼び出し（§17）
js/export-html.js     … プレビューの DOM から Google ドキュメント取り込み用の HTML を作る（iOS の PDF 作成。§17.5）
js/pdf-drive.js       … Drive で HTML を PDF に変換・一時ファイルの削除と後始末・共有シート（iOS の PDF 作成。§17.5）
tests/md-utils.test.mjs, tests/daily.test.mjs, tests/links.test.mjs, tests/vault-index.test.mjs, tests/merge.test.mjs, tests/tags.test.mjs, tests/tag-index.test.mjs, tests/bookmarks.test.mjs, tests/pins.test.mjs, tests/outside.test.mjs, tests/shortcuts.test.mjs, tests/tabs.test.mjs, tests/print.test.mjs, tests/export-html.test.mjs, tests/pdf-drive.test.mjs, tests/drive-api.test.mjs, tests/mock-drive.test.mjs … `node --test tests/*.test.mjs` で実行
docs/SETUP.md         … Google Cloud と GitHub Pages の設定手順（日本語、ユーザー向け）
```

PNG アイコンは SVG から生成してよい（macOS の `sips` や `qlmanage`、または Python 標準ライブラリだけで書いた PNG 生成など、追加インストール不要な方法で）。デザインは黒に近い単色背景＋多面体風の「A」（黒曜石 = obsidian の割れ面をイメージ）。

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
- `signOut()`：保存したトークンを消し、`https://oauth2.googleapis.com/revoke?token=...` に POST（失敗は無視）。自動ログイン用の記録（下記）も消す。
- Drive API が 401 を返したら、トークンを消して「再ログインが必要です」のバナーを出し、ボタンで `signIn()`。自動でリダイレクトはしない（入力中の操作を邪魔しないため）。

### 3.1 自動ログイン

implicit フローではトークンが 1 時間で切れ、リフレッシュトークンも使えない。スマホでは開くたびにトークンが切れているので、ボタンを押さなくても `prompt=none` のリダイレクトで取り直す。

- ログインに成功したら localStorage の `auth:auto` を `'1'` にし、Drive API の `about?fields=user(emailAddress)` で取ったメールアドレスを `auth:hint` に保存する（失敗は無視）。`signIn()` は `auth:hint` があれば `login_hint` に付ける。
- 起動時にトークンがなく、`canAutoSignIn()` が true なら、「ログインしています…」を表示して `signIn({ silent: true })`（`prompt=none` 付き）を呼ぶ。
- `canAutoSignIn()`：`auth:auto` があり（この機能より前のログインで `auth:token` だけ残っている端末も含む）、直前 60 秒以内に自動ログインを試していない（`auth:autoAt`）とき true。繰り返しのリダイレクトを防ぐ。
- Google が `interaction_required`・`login_required`・`consent_required`・`account_selection_required` を返したら、エラーは出さずに通常のログイン画面（ボタン）を出す。その他のエラーは今までどおり表示する。
- アプリ表示中に画面がバックグラウンドから戻ったとき（`visibilitychange` で visible）、トークンが切れていて `canAutoSignIn()` が true なら、下書きを保存してから `signIn({ silent: true })`。
- 使用中の 401 は上記のとおりバナーにする（自動ではリダイレクトしない）。
- ログアウトしたら `auth:auto`・`auth:hint`・`auth:autoAt` を消し、次回はボタンを出す。
- CLIENT_ID がプレースホルダのままなら、ログイン画面に「docs/SETUP.md の手順で CLIENT_ID を設定してください」と表示し、デモモードへのリンクを出す。

## 4. Drive API ラッパー（js/drive.js）

`fetch` で REST v3 を直接呼ぶ。全リクエストに `Authorization: Bearer <token>`。`supportsAllDrives=true` は不要（マイドライブのみ対象）。エラー時は `DriveError{status, message}` を投げる。

インターフェース（mock-drive.js も同じものを実装する）：

| 関数 | 内容 |
|---|---|
| `listChildren(folderId)` | `q = '<id>' in parents and trashed = false`、`fields=nextPageToken, files(id,name,mimeType,modifiedTime,version,parents,headRevisionId,trashed)`、`pageSize=1000`、ページングを全部たどる。フォルダ→名前順（`localeCompare(…, 'ja', {numeric:true})`）で返す |
| `getMetadata(id)` | `fields=id,name,mimeType,modifiedTime,version,parents,headRevisionId,trashed` |
| `readText(id)` | `GET files/{id}?alt=media` → UTF-8 テキスト |
| `readBlob(id)` | 同上 → Blob（画像表示用） |
| `updateText(id, text)` | `PATCH https://www.googleapis.com/upload/drive/v3/files/{id}?uploadType=media&fields=id,name,mimeType,modifiedTime,version,parents,headRevisionId,trashed`、`Content-Type: text/markdown; charset=UTF-8`。返り値のメタデータを返す。`{keepalive: true}` を渡すと `fetch` の `keepalive` で送る（ページを閉じる直前の最終保存用。本文 60000 バイト未満のときだけ使う） |
| `createText(parentId, name, text)` | multipart アップロード（`uploadType=multipart`）、mimeType `text/markdown` |
| `createFolder(parentId, name)` | mimeType `application/vnd.google-apps.folder` |
| `uploadBlob(parentId, name, blob)` | multipart アップロード、mimeType は blob.type |
| `rename(id, newName)` | `PATCH files/{id}` body `{name}` |
| `trash(id)` | `PATCH files/{id}` body `{trashed:true}`（完全削除はしない） |
| `findChild(parentId, name, {folder})` | 名前の完全一致で子を1件探す（`name = '…'` のシングルクォートとバックスラッシュはエスケープ）。無ければ null |
| `search(text)` | `q = fullText contains '…' and trashed = false`、最大50件。`.md` への絞り込みはクライアント側（`isVisibleEntry`）で行う |
| `getRootFolder()` | `files/root` のメタデータ（マイドライブ） |
| `createTempDoc(name, html)` | iOS の PDF 作成用（§17.5）。multipart で、メタデータ `{name, mimeType: 'application/vnd.google-apps.document', appProperties: {mdEditorTemp: '1'}}`（parents なし＝マイドライブ直下）、本文 `text/html; charset=UTF-8`、`fields=id`。`{id}` を返す |
| `exportDocPdf(id)` | `GET files/{id}/export?mimeType=application/pdf` → Blob |
| `deleteTempDoc(id)` | 一時ファイルの完全削除（ゴミ箱に入れない）。先に `files/{id}?fields=id,appProperties` を取り、`appProperties.mdEditorTemp === '1'` でなければ `DriveError` を投げて削除しない。一致したら `DELETE files/{id}`。確認か削除が 404 ならすでに無いものとして成功扱い |
| `listTempDocs()` | `q = appProperties has { key='mdEditorTemp' and value='1' } and trashed = false`、`fields=files(id,createdTime)`、`pageSize=100` |

- `headRevisionId` は本文が変わったときだけ変わる。競合検出に使う（`version` は名前変更などのメタデータ変更でも進むので使わない）。`trashed` はゴミ箱にあるかどうか。

## 5. 画面構成

### 5.1 初回：ルートフォルダの選択
- ログイン後、ルートフォルダ（vault に相当）が未設定ならフォルダ選択画面を出す。マイドライブから階層をたどってフォルダを選ぶ。選んだ `{id, name}` を localStorage に保存。
- 設定メニュー（サイドバー下部の歯車）から「ルートフォルダを変更」「ログアウト」ができる。

### 5.2 レイアウト
- **幅 768px 以上**：左にサイドバー（ツリー、幅 260px）、右にエディタ。サイドバーは開閉できる。
- **幅 768px 未満（iPhone）**：エディタが全画面。左上のボタンでサイドバーがドロワーとして重なって開く。ファイルを開くとドロワーは閉じる。
- `viewport-fit=cover` と `env(safe-area-inset-*)` でノッチ・ホームバーを避ける。`apple-mobile-web-app-capable` 等の meta を入れる。
- iOS で入力欄にフォーカスしたときズームしないよう、textarea / input のフォントサイズは 16px 以上。
- ライト / ダークは `prefers-color-scheme` に従う（設定で固定もできる。§5.7）。

### 5.3 サイドバー（js/tree.js）
- ルートフォルダ以下をツリー表示。フォルダは開いたときに `listChildren` で遅延読み込みし、結果をキャッシュ。
- 表示するのはフォルダと、名前が `.md` で終わるファイルだけ。`.` で始まる名前と `attachments` フォルダは隠す（設定で切り替え不要、固定でよい）。
- 上部に：新規ノート、新規フォルダ、検索ボックス。
- 新規ノート・新規フォルダは「いま選んでいるフォルダ」（最後にクリックしたフォルダ、または開いているノートのフォルダ、なければルート）に作る。名前は独自モーダルで入力（`window.prompt` は使わない）。ノート名に `.md` がなければ付ける。同名があればエラー表示。
- 各項目の「…」メニュー（iPhone でも押せる大きさ）：名前を変更、削除（確認モーダル → ゴミ箱へ）。
- 開いているノートを強調表示。
- 検索：入力して Enter で `drive.search` を呼ぶ。結果のうちルートフォルダ配下のものだけを、親をたどって判定して表示（親 ID → メタデータのキャッシュを使い、たどるのは最大20階層）。結果をクリックで開く。検索欄を空にするとツリーに戻る。

### 5.4 エディタ（js/editor.js）
- ヘッダー：ドロワー開閉ボタン、ファイル名（タップで名前変更）、保存状態の表示（「保存済み」「保存中…」「未保存」「保存エラー」。幅 767.98px 以下では「保存済み」だけ文字を見せず小さい「✓」にし、ノート名を省略されにくくする。DOM の文字は残す。ほかの状態は文字のまま）、更新（↻。ツリー・索引・ピン留めを読み直す。幅が狭いときはアイコンだけ）、編集/プレビュー切り替え、（幅 1100px 以上のときだけ）左右分割表示の切り替え。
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
- 外部リンクは `target=_blank rel=noopener`。相対パスで `.md` に終わるリンクは（URL デコードして）ノートのフォルダ基準で解決し、アプリ内でそのノートを開く（見つからなければ同名のノートをルート配下から探す）。それ以外の http(s) / mailto 以外のリンクは開かずトーストを出す。
- プレビューのチェックボックスは、marked のトークン（`marked.lexer`）から task な list_item を集めてソースの行に対応づけた上で、marked が出力したもの（`data-md-task`）だけを操作できる。対応づけられないノートでは全部無効にして注意書きを出す。生 HTML の `<input>` は無効。
- DOMPurify は `FORBID_ATTR: ['id','name']`、`SANITIZE_NAMED_PROPS: true`（`data-*` は許可）。

### 5.6 画像の追加（js/images.js）
- 入口：ツールバーの画像ボタン、textarea への貼り付け（`clipboardData.files`）、ドラッグ＆ドロップ（Mac）。
- 保存先：**ノートと同じフォルダの `attachments` フォルダ**（無ければ作る）。
- ファイル名：`Pasted image YYYYMMDDHHmmss.<ext>`（Obsidian と同じ形式。同じ秒に複数なら `-1`, `-2` を付ける）。
- 縮小：長辺 2000px を超える、または 2MB を超える画像は、canvas で長辺 2000px 以下に縮小して JPEG（品質 0.85）にする。PNG で小さいもの（スクショ等）はそのまま。GIF はそのまま。
- アップロード中はカーソル位置に `![アップロード中…]()` を仮挿入し、完了したら `![](attachments/Pasted%20image%20….png)` に置き換える（スペースは `%20` にエンコード）。失敗したら仮挿入を消してトースト。

### 5.7 テーマの色（js/theme.js）
- 設定メニュー「テーマの色」で、用意した8色か自由な色（`<input type="color">`）と、明るさ（自動 / ライト / ダーク）を選ぶ。選ぶとすぐ反映して保存する。
- localStorage `theme` に `{color, scheme, css}` を保存する（端末ごと）。`color` が null なら標準の色で、style.css の値をそのまま使う。
- 変わるのは `--accent` `--accent-fg` `--bg-alt` `--border` `--hover`。本文の背景と文字、締め切りの色（`--color-*`）、エラーの色は変えない。
- 選んだ色は、背景とのコントラストが 4.5 以上になるまで、ライトでは黒、ダークでは白を混ぜる。
- 明るさの固定は `<html data-scheme="light|dark">`。自動なら属性を付けない。
- 一瞬標準の色が見えないよう、index.html の `<head>` のスクリプトが保存済みの `css` を先に反映する。
- 印刷（PDF）は `@media screen` の外なので、常に標準の色・白地になる。
- テストは tests/theme.test.mjs。

## 6. 保存と競合（重要）

### 6.1 読み込み
ノートを開くとき `getMetadata` と `readText` を呼び、`baseRev = metadata.headRevisionId` と内容を保持。`metadata.trashed` が true なら §6.5。名前変更は `baseRev` に影響しない（本文が変わらないので `headRevisionId` も変わらない）。

### 6.2 保存
1. `getMetadata` で現在の `headRevisionId` と `trashed` を取得。`trashed` なら保存せず §6.5。
2. `baseRev` と同じなら `updateText`。返ってきた `headRevisionId` を新しい `baseRev` にする。
3. 違う（Mac の Finder や Claude など別の所で本文が変更された）なら、**競合モーダルを出す前に Drive の本文を取得**する。ローカルの本文と同じなら、黙って `headRevisionId` を取り込んで保存済みにする（自分の保存の応答が失われた場合など）。違うときだけ保存を止め、競合モーダルを出す：
   - 「自分の内容を別ファイルとして保存」（先頭・フォーカス。`元の名前 (競合 YYYY-MM-DD HHmm).md` を同じフォルダに作り、Drive の内容を読み込む）
   - 「Drive の内容を読み込む（自分の変更を破棄）」
   - 「自分の内容で上書き」
   - 「あとで決める」
   競合を解決するまで自動保存は止める。
4. 非同期処理（読み込み・競合の解決）の間は `textarea.readOnly = true` にし、終わったら必ず戻す。適用の直前に本文が待つ前から変わっていたら上書きせず競合扱いにする。「自分の内容で上書き」は、送っている間に本文が変わっていたら未保存のまま再保存する。

### 6.3 開いている間の外部変更
ウィンドウにフォーカスが戻ったとき（`visibilitychange` → visible / `focus`）、開いているノートの `headRevisionId` を確認し、未編集で進んでいれば黙って再読み込み（`trashed` なら §6.5）。編集中なら §6.2 の競合扱い（次の保存時に検出される）でよい。

### 6.4 下書き（データを失わないため）
- 入力のたびに（debounce 300ms）localStorage の `draft:<fileId>` に `{text, baseRev, savedAt}` を保存。保存に成功したら消す。
- ノートを開くとき `draft:<fileId>` があり、内容が Drive と違えば：
  - Drive の `headRevisionId` が `draft.baseRev` と同じ → 下書きを復元して保存（トースト「未保存の変更を復元しました」）。
  - 違う → 専用モーダル「端末に未保存の下書きがあります（YYYY-MM-DD HH:mm）。そのあと Drive 側も変更されています。」。選択肢は「下書きを別ファイルとして保存」（先頭・フォーカス）、「Drive の内容を使う（下書きを破棄）」、「下書きで上書き」。
- 再ログインのリダイレクト前、ページ離脱時にも下書きを保存。ページ離脱時の最終保存は `keepalive` 付きで送る（本文 60000 バイト未満）。
- 起動時、最後に開いていたノート（localStorage `lastFileId`）を開き直す。

### 6.5 ゴミ箱のノート
開くとき（`lastFileId` の復元を含む）・保存するとき・外部変更の確認のとき、`trashed` が true なら自動保存を止め、モーダル「このノートは Drive のゴミ箱にあります」を出す。選択肢は「別ファイルとして保存」（元のフォルダ、無ければルートに新しい .md を作る）と「閉じる」（下書きは localStorage に残す）。ゴミ箱のファイルには書き込まない。

### 6.6 ノートの切り替え
`open()` は最初に下書きを保存し、画像アップロード中なら完了を待ち（トースト「画像のアップロードを待っています…」）、`flush()` する。`flush()` は `'saved' | 'clean' | 'error' | 'conflict'` を返す。`error` ならモーダル「保存できていない変更があります（下書きは端末に残っています）」（「このまま移動」/「キャンセル」）、`conflict` なら競合モーダルの解決を待ち、「あとで決める」なら切り替えを取りやめる。`open()` は世代カウンタで直列化し、最新の呼び出しだけが結果を反映する。

## 7. md-utils.js（純粋関数、テストを書く）

最低限これらを export し、`tests/md-utils.test.mjs`（`node:test` と `node:assert`）でテストする：

- `continueList(lineText)` → 次の行に付ける接頭辞、または「リストを終える」ことを表す値、または null
- `toggleTaskAtLine(lineText)` / `toTaskLine(lineText)`（ツールバーのチェックボックス動作）
- `collectTaskTexts(tokens)` → marked のトークンを再帰的にたどった task な list_item の本文（描画順）
- `findTaskLines(source, taskTexts)` → 各タスクに対応するソースの行番号（フェンス内・リスト外のインデントコード内は除く。対応づけられなければ null で、プレビューのチェックボックスは全部無効）
- `toggleTaskOnLine(source, lineIndex)` → その行のチェックボックスだけを反転（`>` やインデントを保つ）
- `indentLine(lineText, delta)`
- `resolveRelativePath(baseSegments, relPath)` → セグメント配列（`.`、`..`、URL デコード、先頭 `/` はルート基準）
- `parseObsidianEmbed(text)` → `![[a.png|300]]` を `{name, width}` に
- `pastedImageName(date, ext, existingNames)`
- `conflictFileName(name, date)`

## 8. デモモード（js/mock-drive.js）

- URL に `?demo=1` を付けると、ログインせずに mock-drive を使って全画面が動く。
- mock-drive はメモリ上に、ルート「デモ」フォルダ・サブフォルダ・いくつかのノート（タスクリスト、画像埋め込み、`[[リンク]]`、コードブロック内の `- [ ]` を含む）・小さな画像（data URL から作った Blob）を持つ。
- `version` は変更ごとに増やし、`headRevisionId` は本文が変わったときだけ変える（名前変更では変えない）。`trashed` も返す。競合を試せるように、`window.__mockDrive.touch(fileId)`（本文の外部変更）と `window.__mockDrive.trashExternally(fileId)`（外部でゴミ箱へ）を用意する。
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
9. 注意：テストモードでは約7日ごとに再同意が要ること、アクセストークンは1時間で切れること（起動時と画面に戻ったときは自動でログインし直す。使用中に切れたらバナーのボタンで再ログイン）

## 10. 範囲外（v1 ではやらない）

オフライン編集、Service Worker、ライブプレビュー（Obsidian の Live Preview 相当）、数式、バックリンク、共有ドライブ、複数アカウント。

## 11. デイリーノート（v1.1）

ボタン1つで「今日のデイリーノート」を開く。無ければ作ってから開く。Obsidian のコア機能「デイリーノート」と、ユーザーが使っている Templater テンプレートの動きに合わせる。

### 11.1 設定の決め方
1. ルートフォルダ直下の `.obsidian/daily-notes.json` があれば読む（`{format, folder, template}`）。Obsidian が書くファイルで、`template` は拡張子 `.md` が省略されることがある（無ければ付ける）。
2. ユーザーが設定メニュー「デイリーノートの設定」で上書きしたら、それを優先（localStorage `dailySettings`）。モーダルに3項目（フォルダ、日付の形式、テンプレートのパス）を出し、初期値は 1. の値。空にすると 1. の値に戻る。
3. どちらも無ければ既定値：フォルダ `Daily`、形式 `YYYY-MM-DD`、テンプレートなし。
- パスはすべてルートフォルダからの相対パス（`/` 区切り、先頭 `/` は無視）。
- `.obsidian/daily-notes.json` は起動後の最初のデイリーノート操作で1回読み、キャッシュする（設定変更とルート変更でキャッシュを捨てる）。

### 11.2 ボタンと操作
- ヘッダーに「今日」ボタン（📅 アイコン＋「今日」、幅が狭いときはアイコンだけ）。
- ショートカット：Cmd+Shift+D（Windows では Ctrl+Shift+D）。
- 押したら：今日の日付（端末のローカル時刻）からファイル名 `<format で整形>.md` を作り、`<folder>/` の中を探す（フォルダが無ければ作る）。あればそれを `open()`。無ければ §11.3 の内容で作成してから `open()`。作成中はボタンを無効にし、連打で2つできないようにする。作成直前にもう一度存在を確認する。
- 開いたらツリーをそのフォルダまで展開して強調する（既存の仕組みがあればそれで。無ければツリーを再読み込みするだけでよい）。

### 11.3 新規作成の内容（テンプレート）
- テンプレートが設定されていて見つかれば、その本文を `renderDailyTemplate` で処理した結果を本文にする。見つからなければ空の本文で作り、トースト「テンプレートが見つかりません: パス」。
- Templater の書式のうち、次だけに対応する：
  - `<%* … %>`（実行ブロック）は**実行せず取り除く**。
  - `<% 式 %>`（出力）は、式が次の形のときだけ値を入れる。それ以外は空文字にして、トースト「テンプレートの一部に対応していない書式がありました」を1回出す：
    - `名前`、`名前 || "既定値"`（名前は §11.4 の変数）
    - `tp.file.title`
    - `tp.date.now("形式")`
  - 閉じタグの `-%>` は直後の改行1つを、開きタグの `<%-` は直前の改行1つを取り除く（Templater と同じ空白制御）。`_%>` / `<%_` は直後/直前の空白と改行をすべて取り除く。
- 文字列の既定値は `"…"` と `'…'` の両方、`\n` `\"` のエスケープに対応。

### 11.4 前日からの引き継ぎ（変数）
ユーザーのテンプレートの実行ブロックがやっていた処理を、アプリ側の純粋関数で再現する（js/daily.js）。
- **前日のノート**：デイリーフォルダ直下の `.md` のうち、拡張子を除いた名前が日付の形式に一致し（形式から作った正規表現：`YYYY`→4桁、`MM`/`DD`→2桁、`M`/`D`→1〜2桁、それ以外の文字はそのまま一致）、今日の名前より辞書順で小さいもののうち最大のもの。無ければ全変数が空。
- **セクション**：前日の本文を行に分け、正規表現に一致する行の次の行から、次の `# `（h1）行の手前までを取り出す。
- 変数：
  - `heavy` = セクション `/^# Heavy Tasks?\s*$/i` から完了タスク行（`/^\s*- \[[xX]\]/`）を除き、各行に `highlightDeadline` をかけ、`\n` で結合して前後の空白を除く。
  - `todo` = 同様（`/^# To do/`）
  - `shop` = 同様（`/^# 買い物リスト/`）
  - `prevLog` = セクション `/^# 活動記録/` のうち `/^## 当日/` の行があればその次の行以降、無ければ全体。`/^\s*-\s*$/` の行（中身のない箇条）を除き、結合して前後の空白を除く。
- `normalizeDeadline(line, todayTitle)`：締切の表記ゆれ（`（締切 11/21）`、`（締め切り：2026-11-25）`、`（締切：2026/11/25（水））` など）を `（締切：YYYY-MM-DD 曜）` に揃える。正規表現（全角括弧と全角コロンに注意）：
  `/（\s*締め?切り?\s*[：:]?\s*(?:(\d{4})[-\/年](\d{1,2})[-\/月](\d{1,2})日?|(\d{1,2})[\/月](\d{1,2})日?)\s*[（(]?[月火水木金土日]?[）)]?\s*）/g`
  年が無い日付は今日の年とし、それが今日より180日以上前になるなら翌年とみなす。曜日は `"日月火水木金土"[UTC の曜日]`。
- `highlightDeadline(line, todayTitle)`：
  1. 先に `<span class="daily-deadline"[^>]*>([^<]*)</span>` を中身だけに戻してから `normalizeDeadline` をかける。
  2. 未完了タスク行（`/^\s*- \[ \]/`）でなければ 1. の結果を返す。
  3. `（締切：YYYY-MM-DD…）` ごとに残り日数 = 締切日 − 今日（`dayNumber`：`/^(\d{4})-?(\d{2})-?(\d{2})$/` を UTC 日数に）を計算する。0以下 → red、1 → orange、2〜3 → yellow、それ以外は変えない。色が付くときは `<span class="daily-deadline" style="color: var(--color-<色>);<残り1以下なら font-weight: 700;>">ラベル</span>` で囲む（style の値は `color: var(--color-red); font-weight: 700;` のように、色の後に半角スペース＋太字指定）。
  - 「今日」は今日のノート名（`todayTitle`）から `dayNumber` で求める。形式が `/^\d{4}-?\d{2}-?\d{2}$/` に合わない場合は端末の今日の日付を使う。
- プレビューで色が出るよう、CSS で `--color-red` `--color-orange` `--color-yellow` を定義する（ライト/ダークそれぞれ読みやすい色）。DOMPurify は `span` の `style` 属性を通すこと（既定で通る。設定で消していないか確認）。

### 11.5 日付の整形
`formatDate(date, format)`：moment.js 互換の最低限のトークン `YYYY` `YY` `MM` `M` `DD` `D` `ddd`（日月火…の1文字）`dddd`（日曜日…）と、`[ ]` で囲んだ文字の素通し。それ以外の文字はそのまま。

### 11.6 デモモード
mock-drive のデモ用ルートに `.obsidian/daily-notes.json`（format `YYYYMMDD`、folder `Daily`、template `templates/Daily Note Template`）、テンプレート（実行ブロック＋ `<% heavy || "- [ ] " %>` などを含む架空の内容）、`Daily/` に「3日前の日付」のノート（Heavy Tasks / To do / 買い物リスト / 活動記録、完了・未完了・締切付きタスクを含む架空の内容）を入れる。**実在のユーザーのノート内容を使わないこと（リポジトリは公開）。**

## 12. Obsidian のリンク形式への対応（v1.2）

ユーザーの vault（約240ノート）で実際に使われている形式（調査済み）：`[[ノート名]]`（約600）、`[[フォルダ/ノート名|表示名]]`、`[[ファイル.pdf]]`（約56）、`![[ファイル.pdf]]`（約49）、`![[画像.png/jpg/jpeg]]`（約33）。見出しリンク `#`・ブロック参照 `#^`・ノートの埋め込み `![[ノート]]` は使われていないが、壊れずに表示されること。vault の `.obsidian/app.json` は `attachmentFolderPath: "/attachments"`（vault 直下）、`useMarkdownLinks` は未設定（= wikilink 形式）。

### 12.1 vault の索引（js/vault-index.js）
- ルートフォルダ以下の**全ファイル**（フォルダ・`.md`・添付）を再帰的に列挙した索引を作る：`{id, name, mimeType, parentId, path}`（path はルートからの相対パス、例 `研究/メモ.md`）。
- 列挙は `listChildren` をフォルダごとに呼ぶ（同時実行は最大6）。`.obsidian` と `.` で始まるフォルダ、`.trash` は中に入らない。
- 作るタイミング：起動後、ルートフォルダが決まったら裏で作り始める。完成前にリンク解決が要る場合は、完成を待つ（最大20秒。超えたら §12.2 の旧方式 `findByName` にフォールバック）。
- 更新：アプリ内で作成・名前変更・削除・画像アップロードをしたら索引も更新する。ヘッダーの「更新」ボタンで作り直す。ほかに、最後に作ってから10分以上経ってフォーカスが戻ったら裏で作り直す。
- 索引は localStorage に保存しない（メモリのみ）。

### 12.2 リンクの解決（Obsidian と同じ規則）
`resolveLink(target, fromNotePath)` → 索引のエントリ or null。純粋関数として md-utils か vault-index に置き、テストを書く。
1. `target` から `#…`（見出し/ブロック）と `|…`（表示名）を取り除き、前後の空白を除く。
2. `/` を含むなら、ルートからのパスとして探す（`.md` が無ければ付けたものも試す）。見つからなければ、ノートのフォルダからの相対パスとしても試す。
3. `/` を含まないなら、名前（拡張子なしなら `名前.md`、拡張子付きならそのまま）が一致するファイルを索引から探す。複数あれば、(a) リンク元ノートと同じフォルダ、(b) パスが最も短いもの、の順で選ぶ。
4. 大文字小文字は区別しない（Obsidian と同じ）。Unicode は NFC に正規化して比較する（Mac 由来の NFD 名に対応）。

### 12.3 プレビューでの表示
- `[[a|表示名]]` は「表示名」で表示する。`[[a#見出し]]` は「a > 見出し」で表示する。
- 見つかるリンクは通常のリンク色、見つからないリンクは薄い色＋点線（Obsidian の未作成リンクと同じ見た目）。見つからないリンクを押したら「ノートが見つかりません: 名前」のトーストを出す（自動作成はしない）。
- 解決したノートへのリンクを押したらアプリ内で開く。`#見出し` 付きなら、開いた後にプレビューでその見出しまでスクロールする（編集表示ならその見出しの行にカーソルを移す）。見出しが無ければノートの先頭のまま。
- **PDF などノート以外のファイル**（`[[x.pdf]]`）：押したら Drive のビューア `https://drive.google.com/file/d/<id>/view` を新しいタブで開く（iPhone では Drive アプリか Safari で開く）。リンクの前に 📄 を付ける。
- **埋め込み**：
  - `![[画像]]`：既存どおり画像表示（`|幅` 対応）。解決は §12.2 を使う（旧方式の「ノートのフォルダ → attachments → …」は §12.2 で見つからないときのフォールバックとして残す）。
  - `![[x.pdf]]`：カード表示（📄 ファイル名、「開く」ボタン = Drive ビューア、「ここに表示」ボタン）。「ここに表示」で `https://drive.google.com/file/d/<id>/preview` の iframe（幅100%、高さ 70vh）を開閉する。最初は閉じた状態（ノートを開くたびに大量の iframe を読み込まないため）。
  - `![[ノート]]`（埋め込み）：中身は展開せず、「↪ ノート名」のリンク表示にする。
  - それ以外の拡張子：📎 付きのリンク（Drive ビューアで開く）。
- コードブロック・インラインコード内の `[[…]]` は変換しない（既存どおり）。

### 12.4 編集時の `[[` 入力補完
- textarea で `[[` を入力すると、カーソル位置の下（iPhone ではキーボードの上に収まる位置）に候補リストを出す。`[[` の後に入力した文字で絞り込む（部分一致、大文字小文字無視、NFC 正規化。ノート名の前方一致 → 部分一致 → パスの部分一致の順に並べ、最大20件）。
- 候補はノート（`.md`）を優先し、その後に添付ファイル。各候補はファイル名（`.md` は省略）と、薄い字でフォルダのパス。
- 選択：上下キー＋Enter/Tab、クリック/タップ。選んだら `[[名前]]` を挿入（同名ファイルが vault に複数ある場合だけ `[[フォルダ/名前]]`。`.md` は付けない。添付は拡張子付き）。すでに `]]` が直後にあれば重ねて付けない。
- Esc、`]]` の入力、カーソルが `[[` の外に出たとき、候補が0件のときは閉じる。IME 変換中（isComposing）は Enter/上下キーを横取りしない。
- 索引が未完成なら「読み込み中…」を表示し、完成したら候補を出す。

### 12.5 画像の保存先と挿入形式を vault の設定に合わせる
- ルート直下の `.obsidian/app.json` を読み（§11.1 の daily-notes.json と同じタイミング・キャッシュ方式）、
  - `attachmentFolderPath`：`/` で始まる → ルートからのパス（`/attachments` ならルート直下の `attachments`）。`./` で始まる → ノートのフォルダからの相対パス。`.`（または `./`）→ ノートと同じフォルダ。未設定 → ルート直下。
  - `useMarkdownLinks`：true なら `![](相対パス)`、false/未設定なら `![[ファイル名]]` で挿入する。
- `.obsidian/app.json` が無い（Obsidian を使っていないフォルダをルートにした）場合は、従来どおり「ノートのフォルダの `attachments`」に保存し `![](attachments/…)` で挿入する。
- アップロードしたファイルは索引にも追加する。

### 12.6 範囲外
リンク先の名前変更に合わせたリンクの自動更新、バックリンク一覧、ノート埋め込みの展開、ブロック参照 `#^` のスクロール。

### 12.7 デモモード
mock-drive のデモに、`.obsidian/app.json`（`attachmentFolderPath: "/attachments"`）、ルート直下の `attachments/`（小さい PDF を1つ：最小の有効な PDF のバイト列でよい、画像1つ）、同名ノートが2つのフォルダにある例、`[[フォルダ/名前|表示名]]`・`[[名前#見出し]]`・`[[x.pdf]]`・`![[x.pdf]]`・`![[ノート]]`・存在しないリンクを含むノートを追加する。mock の Drive ビューア URL は `about:blank#<id>` などでよい（デモでは開けなくてよい）。内容は架空のもの。

## 13. vault の外にあるファイルへのリンク（v1.3）

ユーザーの vault では、`[[x.pdf]]` / `![[x.pdf]]` のリンク先 PDF の多くが vault（ルートフォルダ）の外（マイドライブの別フォルダ）にある。Obsidian では開けなかったが、このアプリでは開けるようにする。

- 対象：§12.2 で解決できなかった、**拡張子が `.md` 以外**のリンクと埋め込み（PDF・画像など）。`.md` ノートは対象外（vault 外のノートに飛ばない）。
- 探し方：マイドライブ全体から名前の完全一致で探す。1つのノートの描画につき、未解決の名前をまとめて1回の `files.list` で問い合わせる（`(name = 'a.pdf' or name = 'b.pdf' …) and trashed = false and mimeType != 'application/vnd.google-apps.folder'`、1回に最大30名前、超えたら分割）。`drive.findManyByName(names)` → `Map<name, entry[]>` を drive.js / mock-drive.js に追加する（名前の比較は NFC 正規化）。
- 結果はセッション中メモリにキャッシュ（見つからなかった名前も「無し」として覚える。ヘッダーの「更新」でキャッシュを捨てる）。
- 表示：
  - 見つかったもの：通常の 📄/📎 リンク・PDF カード・画像表示と同じ。ただし vault 外であることがわかるよう、リンクの後ろに小さく薄い字で「（vault 外）」を付ける（title 属性に Drive 上のフォルダ名を入れる。フォルダ名は parents[0] の getMetadata で取り、キャッシュ）。
  - 同名が複数見つかったら、更新日時が最新のものを使い、「（vault 外・同名 N 件）」と表示。押すと選択モーダル（各候補のフォルダ名と更新日時）を出し、選んだものを開く（選択は記憶しない）。
  - 見つからなかったもの：従来どおり未解決表示。
- 問い合わせ中は、リンクを「確認中」の薄い表示にしておき、結果で差し替える。問い合わせが失敗したら未解決表示のまま（トーストは出さない）。
- mock-drive：ルートフォルダの外に「資料」フォルダを作り PDF を1つと、同名 PDF を2か所に置く。デモノートに vault 外 PDF へのリンク・埋め込み・同名のケースを追加する。

## 14. 重ならない変更の自動マージ（v1.3）

Mac の自動処理（カレンダー取得など）が、アプリで編集中のノート（特に今日のデイリーノート）の別の場所を1時間ごとに書き換える。これまでは保存時に必ず競合モーダルが出ていた。**変更箇所が重ならなければ、自動で両方の変更をまとめて保存する。**

### 14.1 三方向マージ（js/merge.js、純粋関数、テスト必須）
- `diffLines(a, b)`：行単位の差分（Myers 法または LCS。数千行で実用速度）。行の区切りは `\n`（`\r\n` は事前に `\n` に揃える。元が `\r\n` だったかは覚えておき、保存時に戻す必要はない＝アプリは `\n` で保存してよい）。
- `merge3(base, local, remote)` → `{ ok: true, text } | { ok: false }`
  - base→local と base→remote の変更ハンクを求め、**base 上で重なる、または隣接する（間に変更されない行が0行）**ハンクがあれば衝突（`ok:false`）。ただし両者が同じ変更をしているハンクは衝突ではない（1回だけ適用）。
  - 衝突が無ければ、両方の変更を base に適用した結果を返す。
  - 末尾の改行の有無も正しく扱う（テストで確認）。
- `mapCursor(local, merged, offset)`：local でのカーソル位置（文字オフセット）を merged での位置に移す。カーソルのある行が local 側で残っていれば、その行の中の同じ列に。消えていれば近い位置に。
- テスト：重ならない変更（前後・離れた場所）、同じ変更、隣接して衝突、重なって衝突、片方だけ変更、追加のみ／削除のみ、空ファイル、末尾改行、日本語、カレンダー区間（`<!-- calendar-auto:start -->`〜`end`）だけが外部で書き換わり local は別のセクションを編集したケース、mapCursor。

### 14.2 base（共通の祖先）の持ち方
- エディタはノートごとに `baseText`（最後に Drive と一致していた内容＝読み込み時・保存成功時・マージ保存成功時の本文）をメモリに持つ。
- 下書き（localStorage `draft:<fileId>`）にも `baseText` を保存する（ただし本文が 200KB を超えるノートでは保存しない）。
- `baseText` が無い場合（古い形式の下書きなど）は、Drive の版の API で base を取る：`GET files/{id}/revisions/{baseRev}?alt=media`（`drive.readRevisionText(id, revId)` を drive.js / mock-drive.js に追加）。取れなければ（404 等）自動マージは諦めて従来の競合モーダル。

### 14.3 どこで使うか
- §6.2 の保存時に `headRevisionId` の不一致を見つけたら、既存の「本文が同じなら黙って採用」の後、競合モーダルを出す前に：
  1. remote 本文（すでに取得しているもの）、local（textarea の現在値）、base で `merge3`。
  2. `ok` なら：merged を保存する（保存直前に再度 `headRevisionId` を確認し、また変わっていたら 1. からやり直す。最大3回、超えたら競合モーダル）。保存中は §6 の既存のロック（readOnly）を使う。保存後、textarea を merged に置き換え、`mapCursor` でカーソルとスクロール位置を保つ。保存中に打たれた文字がある（textarea.value が local と違う）場合は、置き換えずにもう一度 1. から（その時点の textarea を local として）やり直す。
  3. トースト「別の場所の変更と自動でまとめました」を出す（同じノートで連続するときは10秒に1回まで）。
  4. `ok:false` なら従来の競合モーダル。
- §6.3 のフォーカス復帰時の外部変更チェックで、編集中（dirty）かつ remote が進んでいた場合も、同じ手順で自動マージして保存する（未編集なら従来どおり黙って再読み込み）。
- 開いているノートが未編集で開きっぱなしの間にも外部変更を取り込めるよう、**表示中は60秒ごとに** `headRevisionId` を確認する（ページが hidden の間はしない）。進んでいれば、未編集なら黙って再読み込み（カーソル位置は mapCursor で保つ）、編集中なら上の自動マージ。
- 古い下書きの復元（§6.4、下書きモーダル）は**自動マージしない**（日時がかなり前の可能性があるため、従来どおりユーザーに選ばせる）。ただし、下書きモーダルの選択肢の先頭に「自動でまとめる」を、`merge3` が ok のときだけ追加する。

### 14.4 mock-drive
- `window.__mockDrive.touch(fileId)` は今は末尾に追記する。これに加え、`window.__mockDrive.editExternally(fileId, (text) => newText)` で任意の外部変更を模擬できるようにする。
- 版の履歴を持ち、`readRevisionText` に対応する。

## 15. タグ（v1.4）

Obsidian と同じ書き方のタグを扱う。本文の `#タグ` と、frontmatter（ノート先頭の `---` で囲んだ YAML）の `tags:`。

### 15.1 タグの規則（js/tags.js、純粋関数、テスト必須）
- **本文のタグ**：`#` の直前が行頭か空白で、`#` の後に「文字・数字・`_`・`-`・`/`・絵文字」が1文字以上続くもの。それ以外の文字（空白、`、。「」` などの句読点、ASCII の記号）でタグは終わる。
  - 数字だけ（`#123`、`#2024/12`）はタグではない。末尾の `/` は取り除く。`/` で始まるものはタグではない。
  - `#親/子` は入れ子のタグ（`#親` で絞り込むと `#親/子` のノートも含む）。
  - フェンス付きコードブロック・インラインコードの中は対象外。`# 見出し`（`#` の後が空白）はタグではない。`[[a#見出し]]` や URL の `#` は直前が空白でないので対象外。
- **frontmatter のタグ**：1行目が `---` で、後ろに `---`（または `...`）の行がある場合だけ frontmatter とみなす。キー `tags` / `tag`（大文字小文字は無視）の値を読む。
  - 形式：`tags: [a, b]`、`tags: a, b`、`tags: a b`、`tags:` の次の行から `  - a` のリスト。値の先頭の `#` と前後の引用符は取り除く。タグの規則に合わない値は無視する。
- 比較は大文字小文字を区別せず、NFC に正規化する（Obsidian と同じ）。表示名は最初に見つかった綴り。
- `extractTags(text)` → タグの配列（frontmatter → 本文の順、重複なし）。

### 15.2 タグの索引（js/tag-index.js）
- 全ノートのタグを知るには本文が要るので、vault の索引（§12.1）の `.md` を全部読む。**差分だけ読む**：ノートごとに `headRevisionId`（vault の索引のエントリに `rev` として持たせる）と抜き出したタグを localStorage（キー `tagCache`、`{v, rootId, notes: {id: [rev, ...tags]}}`）に保存し、次回からは `rev` が変わったノートと新しいノートだけ読む。ルートフォルダが変わったら捨てる。
- 読み込みは vault の索引ができた・変わったときに裏で行う（同時実行は最大4。25件ごとと完了時に保存）。読めなかったノートは次の機会に読み直す。vault から消えたノートはキャッシュからも消す。
- 開いているノートは、編集中の本文から1.5秒ごとにタグを取り直して反映する（保存は待たない。キャッシュには書かない）。
- 状態（読み込み中 n/m・完了）を返す。サイドバーのタグ一覧と `#` 補完はこの索引を使う。

### 15.3 プレビュー
- 本文の `#タグ` をタグ風の見た目（角丸の薄い背景）にする。コード・リンクの中は変換しない。押すとサイドバーのタグ表示でそのタグのノート一覧を開く（iPhone ではドロワーを開く）。
- frontmatter は Markdown として描画せず（今は `---` が罫線・見出しになってしまう）、ノートの先頭に「プロパティ」の小さな表（キーと値）として出す。`tags` の値はタグ風の見た目で、押せる。
- タスク行の対応づけ（§5.5）が frontmatter の分だけずれないよう、描画用のソースでは frontmatter の行を空行に置き換える（行数は変えない）。

### 15.4 サイドバーのタグ一覧
- 検索欄の下に「ファイル / タグ」の切り替えを置く。
- タグ表示：vault の全タグを名前順に、使っているノートの数付きで並べる。入れ子のタグは親の下にまとめ、▸/▾ で開閉する（親の数は子孫を含むノートの数）。
- タグを押すと、そのタグ（と子孫のタグ）が付いたノートの一覧（ノート名とフォルダ）。押すと開く。「← タグ一覧」で戻る。
- 読み込み中は「タグを読み込み中… n/m」を上に出し、そこまでの結果を表示する。
- 検索欄に `#タグ` または `tag:タグ` を入れて Enter すると、全文検索ではなくタグ表示に切り替えてそのタグのノート一覧を出す。

### 15.5 編集時の `#` 入力補完
- 行頭か空白の後に `#` と1文字以上を入力すると、既存のタグを候補に出す（`[[` 補完と同じポップアップ・同じ操作。IME 変換中は Enter/上下キーを横取りしない）。
- 並び：タグ名の前方一致（入れ子の各階層の前方一致も含む）→ 部分一致、それぞれ使っているノートの多い順。最大20件。候補の右に件数。
- 選ぶと `#タグ` に置き換え、直後が空白・行末でなければ空白を1つ付ける。いま入力中の文字列そのもの（このノートにしか無いもの）は候補に出さない。
- コードブロック・インラインコードの中では出さない。索引が空で読み込み中なら「読み込み中…」。

### 15.6 範囲外
タグの名前の一括変更、タグの AND / OR 検索、タグの色分け、`%%コメント%%` 内のタグの除外。

### 15.7 デモモード
デモのノートに、本文のタグ（入れ子を含む）と frontmatter の tags を付ける。

## 16. ピン留め（v1.5）

よく使うノートをサイドバーの上に固定する。保存先は Obsidian のブックマーク（コアプラグイン「Bookmarks」）と同じ `.obsidian/bookmarks.json` なので、Mac と iPhone で同じピンが見え、Obsidian で付けたブックマークとも共有される。ピン留めできるのはノート（`.md`）だけ。

### 16.1 形式（js/bookmarks.js、純粋関数、テスト必須）
- `{"items": [...]}`。項目は `{"type": "file", "ctime": ミリ秒, "path": "フォルダ/ノート.md", "subpath"?: "#見出し", "title"?: "表示名"}`、`{"type": "group", "title", "items": [...]}` など。パスはルートからの相対パス（先頭の `/` なし）。
- 一覧に出すのは `type: "file"` で `.md` のもの。グループの中も順にたどって平らにする（グループの名前は出さない）。同じノート・同じ見出しは最初の1つだけ。
- `subpath` が `#見出し` なら「ノート名 › 見出し」と表示し、開くとその見出しへ移動する（`#^ブロック` はノートを開くだけ）。`title` があればそれを表示名にする。
- このアプリが変えるのは `type: "file"` の項目だけ。グループ・フォルダ・検索・URL などの項目と未知のキーはそのまま残す。字下げは2スペース（Obsidian と同じ）。
- パスの比較は大文字小文字を区別せず、NFC に正規化する。
- ピン留めは末尾に `{type: "file", ctime, path}` を足す。外すときはグループの中も含めて同じノート（見出しなし）の項目をすべて消す。空になったグループは残す。

### 16.2 読み込みと書き込み（js/pins.js）
- ルートが決まったとき・ヘッダーの「更新」・フォーカスが戻ったとき（前に読んでから1分以上経っていれば）に `.obsidian/bookmarks.json` を読む。無ければ空。
- 変更は画面に先に反映し、Drive への書き込みは順番に行う。**書く前に毎回 Drive から読み直し**、その内容に変更を当てて書く（ほかの端末や Obsidian での変更を消さないため）。`.obsidian` フォルダやファイルが無ければ作る（`application/json`）。
- 書き込みに失敗したらトーストを出し、Drive の内容を読み直して画面を戻す。
- JSON として壊れているときは書き換えない（ピン留め欄に「形式が正しくありません」と出し、ピン留めの操作もできなくする）。
- アプリ内でノート・フォルダの名前を変えたらパスを直し、ゴミ箱に入れたらそのピン留め（フォルダなら中のノートのものも）を外す。どちらもピン留めに関係しなければ Drive には触らない。

### 16.3 画面
- サイドバーの「ファイル」表示で、ツリーの上に「ピン留め（件数）」欄を出す（無ければ出さない）。見出しを押すと開閉（状態は localStorage）。各行はピンのアイコンとノート名。押すと開く。開いているノートを強調する。
- 行の「✕」でピン留めを外す（マウスのある端末ではホバー時だけ表示、iPhone では常に表示）。vault の索引にないノートは取り消し線で表示し、押すと「見つかりません」。
- 検索結果を表示している間は、ツリーと一緒に隠す。
- ピン留め・解除の入口：上部バーの 📌 ボタン（開いているノート。ピン留め中は濃く表示）と、ツリーのノートの「…」メニューの「ピン留め」/「ピン留めを外す」。

### 16.4 範囲外
フォルダ・検索・見出しのピン留めをこのアプリから付けること、並べ替え、グループの作成・表示。

### 16.5 デモモード
デモの `.obsidian/bookmarks.json` に、はじめに.md と（グループの中の）研究/研究メモ.md を入れておく。

## 17. PDF 書き出し（v1.6）

開いているノートを PDF にする。**`window.print()` と印刷用 CSS を使い、ユーザーが印刷画面で「PDFに保存」を選ぶ。** ライブラリを足さずに済み、Mac の Chrome / Safari と iOS Safari のどれでも同じ方式で動くため、この方式にした。

### 17.1 ボタンとショートカット
- 上部バーの `#btn-split` の直前に「PDF」ボタン（`#btn-pdf`）。幅 768px 以上では常に表示。767.98px 以下では上部バーが狭いため、プレビュー表示（`#main[data-mode="preview"]`）のときだけ表示する。
- Cmd/Ctrl+P（shift / alt なし）。ノートが開いているときだけ `preventDefault` して同じ処理を呼ぶ（textarea にフォーカスがあっても効く）。開いていなければブラウザの印刷に任せる。
- ノートが開いていないときにボタンを押したら、トーストで知らせる。

### 17.2 準備の流れ（`exportPdf`、js/app.js）
1. 実行中（`pdfBusy`）なら何もしない。ボタンは実行中 disabled にする。
2. 保留中のプレビュー描画を止め、本文を取る。準備が 500ms を超えたらトースト「PDFを準備しています…」。
3. `preview.render(text)` を待つ。`render` は画像と [[リンク]] の解決（vault 外の検索を含む）が終わると、「その描画がまだ最新か」の真偽値で解決する Promise を返す（描画自体は同期的。失敗しても reject しない）。false なら中止する。続けて `waitForImages`（既定15秒）で画像の読み込みを待つ。待つ間にノートや本文が変わったときも中止する。画像が時間切れなら、トーストで知らせて続行する。編集モードでもモードは切り替えない（`#preview` は画面上は非表示のまま、印刷 CSS で表示する）。
4. `navigator.userActivation.isActive` が false（準備が長引き、Safari が自動印刷とみなしてブロックしうる）なら、「印刷画面を開く」ボタンだけのモーダルを挟み、押された操作から印刷する。
5. iOS のホーム画面アプリ（`needsDrivePdf()`）なら、印刷は呼ばずに §17.5 の Drive 方式へ進む（4 のモーダルも出さない）。
6. `printPage(pdfTitle(ノート名))`。`document.title` をノート名（`.md` と禁止文字を除く）にして `window.print()` を同期的に呼ぶ（保存時のファイル名になる）。タイトルは afterprint では戻さず（iOS では afterprint がダイアログを閉じる前に発火する）、印刷のあと最初の pointerdown / keydown で戻す。`beforeprint` が発火しない（print が無い・例外・2秒）ときは false を返す。タッチ端末（`isTouchDevice()`）なら §17.5 の Drive 方式に切り替え、そうでなければトースト「印刷画面を開けませんでした。もう一度試してください」を出す。

### 17.3 印刷用 CSS（css/style.css 末尾）
- `@page { size: A4; margin: 18mm 16mm; }`。
- `@media print` で、`:root` の色変数をライトの値に上書きして白地に黒字にする（端末がダークモードでも）。
- `#preview` 以外の画面部品を隠し、html / body / #app / #main / #panes / #preview を block・高さ自動・overflow 可視・static にして複数ページに続くようにする。文字は 11pt、行間 1.7。
- 改ページ：見出しの直後で切らない。画像・表の行・PDF カードは途中で切らない。表の見出し行は各ページで繰り返す。
- pre は折り返す。画像は幅 100%・高さ 240mm まで。背景色は `print-color-adjust: exact` で残す。
- 操作用の部品（PDF カードのボタンと iframe、タスク無効の注意書き、vault 外のマーク）は印刷しない。

### 17.4 未確認のこと・範囲外
- iOS のホーム画面アプリ（スタンドアロン）では印刷画面が開かないことを、実機で確認した。そのため §17.5 の方式を使う。
- 範囲外：Mac など印刷画面が使える環境で、PDF を Drive に直接保存すること。

### 17.5 iOS での PDF 作成（Drive で変換）
`needsDrivePdf()`（`navigator.standalone === true` かつ `maxTouchPoints > 1`）のとき、または印刷が開けなかったタッチ端末で使う。Mac の動作は変えない。

- **流れ**（`exportPdf` の描画・画像待ち・変更の確認までは共通。その後 `exportPdfViaDrive`）：
  1. トースト「PDFを作っています…」。
  2. `buildExportHtml(#preview, ノート名)`（js/export-html.js）で、描画済みのプレビューを複製して自己完結した HTML にする（元の DOM は変えない）。
  3. `convertHtmlToPdf`（js/pdf-drive.js）：`createTempDoc` → `exportDocPdf` → `deleteTempDoc`（成功でも失敗でも）。
  4. `File`（`<ノート名>.pdf`）を作り、モーダル「PDFができました」の「共有・保存する」を押したときに `sharePdf` で共有シートを開く（`navigator.share` をユーザー操作の中で同期的に呼ぶ）。`navigator.canShare` が使えなければ `<a download>` でダウンロードさせる（objectURL は60秒後に revoke）。共有の例外はトーストで知らせる。
- **変換中の変更**：本文やノートが変わっても、開始時の内容の PDF として続ける。`pdfBusy` とボタンの disabled は最後まで保つ。
- **一時ファイル**：マイドライブ直下（vault の中には作らない）に、名前「Abasidian の一時ファイル（自動で削除されます）<ノート名>」の Google ドキュメントとして作る。目印は `appProperties.mdEditorTemp = '1'`。この目印がないファイルは削除しない。削除はゴミ箱に入れず完全削除。
- **後始末**：変換の開始時に localStorage の `pdfTempPending` を立て、削除できたら消す（前回の消し残しのフラグがすでに立っていたら、起動時の後始末まで残す）。削除に失敗したら1回だけ再試行し、それでも駄目ならフラグを残して PDF は返す（このときトースト「ドライブに一時ファイルが残っています。次に起動したときに削除します」）。`createTempDoc` が失敗したときもフラグは残す（応答だけ失われてファイルができていることがあるため）。起動時（ルート決定後）に `cleanupTempDocs` を裏で1回呼ぶ。フラグがあるときだけ `listTempDocs` を呼び、作成から10分以上たったものを削除する（別の端末で変換中のものを消さない）。10分未満のものや削除に失敗したものが残らなければフラグを消す。例外は投げない。
- **HTML の作り方**（`buildExportHtml`）：Google ドキュメントは `<style>` とインラインスタイルの一部しか解釈しないため、重要な見た目はインラインスタイルでも付ける。操作用の部品（ボタン、PDF カードの本体、タスク無効の注意書き、vault 外のマーク）は消す。チェックボックスは `☑` / `☐` の文字にする。wikilink とタグなど http(s)/mailto 以外のリンクは文字だけにする。frontmatter のプロパティは2列の表にする。`var(--color-*)` は実際の色に置き換える。pre は等幅・背景つきの段落にし、空白とタブを `&nbsp;` で保つ。画像は、blob: / data: のものを canvas で白地の JPEG（長辺 1400px 以下・品質 0.85）にする。HTML 全体が 4.5MB を超えたら長辺 900px・品質 0.7 で作り直す。http(s) の画像は URL のまま残す。読み込めていない画像と変換に失敗した画像は「（画像を表示できません: alt）」の文字にする。
- **上限**：Google ドキュメントの PDF export は 10MB まで。超えると 403（`exportSizeLimitExceeded`）になり、トースト「PDFが大きすぎます（上限10MB）。画像を減らして試してください」を出す。
- **見た目が Mac と違う**：Mac の印刷用 CSS ではなく Google ドキュメントの取り込みで組むため、余白、フォント、表や引用の見た目は Mac の PDF と一致しない。
- **未確認**：変換結果の見た目と、iOS の共有シートの動作は、実機で未確認。
- **デモモード**：mock-drive の `createTempDoc` などは一時ファイルを nodes と別の Map に持ち、一覧や検索には出さない。`exportDocPdf` は最小の PDF を返す。`window.__mockDrive.tempDocs()` で残っている一時ファイル、`window.__mockDrive.lastTempHtml()` で最後に渡された HTML を見られる。

## 18. ドライブのショートカット（v1.7）

ルートフォルダの外にある `.md` やフォルダを、Google ドライブの「ショートカット」をルートの中に置くだけで表示・編集できるようにする。

- `withShortcuts(drive)`（js/shortcuts.js）が drive.js / mock-drive.js を包む。一覧・検索のエントリは **id がリンク先**、**名前と親がショートカット**のものになり、`shortcutId` が付く。本文の読み書き・競合検出・下書きはリンク先に対して行う（元のファイルに保存される）。
- `getMetadata(リンク先)` も名前と親を置き場所のものに差し替えるので、ルート配下の判定・検索・ピン留め・タグ・`[[リンク]]` はそのまま動く。
- 名前変更と削除は**ショートカット自体**に対して行い、元のファイルは変えない。ただし、フォルダのショートカットの**中にある**ファイルは元のファイルそのものなので、名前変更・削除は元に及ぶ（削除の確認にその旨を出す）。
- リンク先がルートの中にある、または同じリンク先が複数の場所に見える場合は `duplicate` を付け、索引には1つだけ入れる。ルートの中の実際の場所を優先し、外のものは最初に見つけた場所を使う。
- リンク先が無い・ゴミ箱・権限なしは `broken`。ツリーに「（リンク切れ）」と出し、開かない。
- ショートカットが親のフォルダを指していても、索引・ツリーは同じフォルダを繰り返したどらない。
- ツリーではショートカットに「↗」を付ける。リンク先が `.md` なのにショートカットの名前に `.md` が無ければ、補って表示する。
- ルートフォルダの選択画面では、ショートカットを出さない。
- 制限：ドライブの中にあるものだけが対象。直接ショートカットを置いたノートの相対パスの画像・`.md` へのリンクは、元のファイルのあるフォルダ → ルートの順に探す。

## 19. ノートに貼ったドライブの URL（v1.8）

プレビューで `https://drive.google.com/file/d/<ID>/view`（`open?id=<ID>`・`uc?id=<ID>` も）へのリンクを押したとき、リンク先が `.md` ならドライブの画面ではなくアプリの中で開く。リンク先は vault の外でもよい。

- URL の解析は `driveFileId`（js/links.js、純粋関数）。描画のあと `getMetadata` で名前を調べ、`.md` なら `[[リンク]]` と同じ見た目（class `drive-note`）にする。結果はセッション中キャッシュし、失敗は覚えない。調べるのに失敗したまま押されたら調べ直し、それでも駄目ならトーストで知らせる（403・404 はそのうえでドライブを開く）。
- `.md` 以外（PDF・画像など）、ゴミ箱・権限なし、フォルダや Google ドキュメントの URL は、従来どおりブラウザの新しいタブで開く。Cmd / Ctrl / Shift / Option を押しながらのときもブラウザに任せる。
- 調べ終わる前に押されたら、結果を待ってから開く。
- vault の外のノートを開いている間：編集は元のファイルに保存する。ピン留めは使えず、タグ一覧・検索には入らない。新規ノートの作成先は変えない。相対パスの画像と `.md` へのリンクは、そのノートのフォルダ → ルートの順に探す。次の起動・再ログインのあとも開き直す（localStorage の `lastFileOutside`）。

## 20. 公開した変更をすぐ反映する（v1.8）

GitHub Pages は `Cache-Control: max-age=600` を返すため、公開から10分ほどは、開き直しても古い版や新旧の混ざった版が動くことがある。

- index.html の先頭のスクリプトが、js/app.js から import をたどって全モジュールと css/style.css を `cache: 'no-cache'` で取り直してから、app.js を読み込む。変わっていなければ 304 なので軽い。
- index.html 自体が変わっていたら1回だけ読み直す（ログインから戻った直後は行わない）。
- 3秒以内に確かめられなければ（圏外など）、手元の版で始める。

## 21. ノートのタブ（v1.9）

上部バーの下に、開いているノートのタブを並べる。タブが1つ以下のときは列ごと隠す。

- **新しいタブで開く**：プレビューの中のノートへのリンク（`[[リンク]]`、相対パスの `.md`、ドライブの URL）と、ツリーの「…」メニューの「新しいタブで開く」。今のタブの右に足す。
- **今のタブで開く**：ツリー、検索、ピン留め、タグ一覧、今日のデイリーノート。
- どちらも、そのノートのタブがすでにあればそれに切り替える（同じノートを2つのタブで開かない）。
- タブの「×」か中ボタンで閉じる。開いているノートのタブなら右隣（無ければ左隣）に切り替わる。保存できずに切り替えをやめたときは閉じない。
- 本文を持つのは今までどおり開いている1つだけ（js/editor.js は変えない）。切り替えるたびに保存してから読み込むので、ほかの端末での変更も反映される。元に戻す（undo）の履歴は切り替えると消える。
- タブごとのスクロール位置はセッション中だけ覚える。タブの一覧は localStorage の `tabs` に保存し、次の起動でも出す（端末ごと）。
- ノートを削除したらそのタブも消え、ルートフォルダを変えたらすべて消える。

## 22. リンク用ファイル（v1.10）

ドライブの正式なショートカットを作れないツール（Claude のドライブ連携など）でも、外のノートやフォルダを一覧に出せるようにする。

- 形式：ルートの中の好きな場所に置いた `<表示名>.link.md`。本文の**最初のドライブの URL**（`/file/d/<ID>`・`/drive/folders/<ID>` など）がリンク先。ほかの文章が書いてあってもよい。ふつうのテキストファイルなので、ドライブのアプリや Obsidian では、URL の書かれたノートとして開ける。
  例：`50_Travel.link.md` の中身が `[50_Travel](https://drive.google.com/drive/folders/<ID>)`
- リンク先が `.md` かフォルダなら、ショートカット（§18）とまったく同じに扱う（一覧に「↗」付きで出る、索引・検索・タグに入る、編集は元のファイルへ、名前変更と削除はリンク用ファイルだけ）。フォルダは中のノートとサブフォルダも出る。
- 一覧に出る名前は `.link` を除いたもの。アプリで名前を変えても、実際のファイル名の `.link.md` は保つ。
- URL が無い、または PDF などへのリンクなら、ふつうのノートとして出す（開いて書き直せるように）。リンク先が無い・開けないときは「（リンク切れ）」。
- 本文は版（`headRevisionId`）ごとにキャッシュし、変わったときだけ読み直す。
