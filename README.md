# md-editor

Google Drive 上の Markdown ノートを、Mac のブラウザと iPhone の Safari（ホーム画面に追加）から編集する Web アプリ。サーバー不要の静的ファイルだけで動く。

- 設定手順：[docs/SETUP.md](docs/SETUP.md)
- 仕様：[docs/SPEC.md](docs/SPEC.md)
- デモ（ログイン不要）：`python3 -m http.server 8080` → http://localhost:8080/?demo=1
- テスト：`node --test tests/*.test.mjs`
