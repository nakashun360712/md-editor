# セットアップ手順

md-editor を自分の Google アカウントで使えるようにするための設定です。サーバーは不要で、Google Cloud の設定と GitHub Pages の公開だけで動きます。

## 1. Google Cloud Console でプロジェクトを作る

1. <https://console.cloud.google.com/> を開き、使いたい Google アカウントでログインする。
2. 画面上部のプロジェクト選択 → 「新しいプロジェクト」を押す。
3. プロジェクト名（例: `md-editor`）を入れて「作成」。作成後、そのプロジェクトを選択した状態にする。

## 2. Google Drive API を有効にする

1. 左メニュー「API とサービス」→「ライブラリ」を開く。
2. 「Google Drive API」を検索して開き、「有効にする」を押す。

## 3. OAuth 同意画面（Google Auth Platform）を設定する

1. 左メニュー「API とサービス」→「OAuth 同意画面」（または「Google Auth Platform」→「ブランディング」）を開く。
2. ユーザーの種類は「外部」を選ぶ。
3. アプリ名（例: `md-editor`）、ユーザーサポートメール、デベロッパーの連絡先メールを入力する。
4. 「データアクセス」（スコープ）で「スコープを追加または削除」を押し、`https://www.googleapis.com/auth/drive`（Google ドライブのすべてのファイルの表示、編集、作成、削除）を追加する。
5. 「対象」（テストユーザー）で、自分の Google アカウントのメールアドレスをテストユーザーに追加する。
6. 公開ステータスは「テスト」のままでよい。

## 4. OAuth クライアント ID（ウェブアプリケーション）を作る

1. 「API とサービス」→「認証情報」→「認証情報を作成」→「OAuth クライアント ID」を選ぶ。
2. アプリケーションの種類は「ウェブ アプリケーション」。名前は任意。
3. 「承認済みの JavaScript 生成元」に次の2つを追加する。
   - `http://localhost:8080`
   - `https://<GitHubユーザー名>.github.io`
4. 「承認済みのリダイレクト URI」に次の4つを追加する（末尾のスラッシュ有無の両方を入れておく）。
   - `http://localhost:8080`
   - `http://localhost:8080/`
   - `https://<GitHubユーザー名>.github.io/md-editor/`
   - `https://<GitHubユーザー名>.github.io`
5. 「作成」を押す。表示される「クライアント ID」（`xxxx.apps.googleusercontent.com`）をコピーする。クライアント シークレットは使わない。

`<GitHubユーザー名>` は自分の GitHub ユーザー名に置き換えてください。リポジトリ名を `md-editor` 以外にした場合は、URI のパスもそのリポジトリ名に合わせます。

## 5. `js/config.js` に CLIENT_ID を書く

`js/config.js` の次の行を、コピーしたクライアント ID に書き換えます。

```js
export const CLIENT_ID = 'YOUR_CLIENT_ID.apps.googleusercontent.com';
```

CLIENT_ID は秘密情報ではないので、公開リポジトリにそのままコミットして構いません（クライアント シークレットは使っていません）。

## 6. ローカルで試す

```sh
cd md-editor
python3 -m http.server 8080
```

ブラウザで <http://localhost:8080/> を開き、「Google でログイン」を押します。初回は「Google hasn't verified this app」と出ますが、テストユーザーに自分を追加していれば「詳細」→「（アプリ名）に移動」で進めます。ログイン後、ノートを保存しているフォルダ（Obsidian の vault に相当）を選びます。

Google にログインせずに機能だけ試したいときは <http://localhost:8080/?demo=1> を開きます（デモモード。内容はリロードで消えます）。

## 7. GitHub Pages で公開する

1. このフォルダを GitHub のリポジトリ（例: `md-editor`）に push する。
2. リポジトリの Settings → Pages を開く。
3. Source を「Deploy from a branch」、Branch を `main` / `/ (root)` にして Save。
4. 数分後に `https://<GitHubユーザー名>.github.io/md-editor/` で開けるようになる。

## 8. iPhone にインストールする

1. iPhone の Safari で `https://<GitHubユーザー名>.github.io/md-editor/` を開く。
2. 共有ボタン → 「ホーム画面に追加」を押す。
3. ホーム画面のアイコンから起動する。初回はログインが必要です。

**iPhone では、Safari のタブではなくホーム画面に追加したアプリから使ってください。** Safari のタブで開いたサイトは、7日間訪れないと端末内のデータ（未保存の下書きを含む）が消されることがあります。

## 9. 注意

- OAuth の公開ステータスが「テスト」の間は、**約7日ごとに再同意**（再ログイン）が必要です。
- アクセストークンは **1時間で切れます**。アプリを開いたときやアプリに戻ってきたときに切れていれば、ボタンを押さなくても自動でログインし直します（Google の画面が一瞬表示されて戻ってきます）。Google からログアウトしていたなど、自動で通らなかったときはログインボタンが出ます。使っている途中で切れると画面上部に「再ログインが必要です」と出るので、ボタンを押してください。Google にログイン済みなら、すぐにアプリへ戻ってきます。再ログインはリダイレクトで行われ、終わると同じノートに戻ります。未保存の内容は、ログインの前に端末内へ下書きとして保存され、戻ってきた後に復元されます。
- データは Google Drive にだけ置かれます。端末内には、ログイン情報・設定・未保存の下書きだけが保存されます。
