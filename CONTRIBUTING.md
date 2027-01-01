# Saku² へのコントリビュートガイド

Saku² への Issue 投稿・改善提案・Pull Request を歓迎します。  
本プロジェクトは「軽快さ・安全性・シンプルさ」を最優先にしています。参加前に以下の手順と方針をご確認ください。

## 1. まず確認すること（セキュリティ注意）

- Issue / PR に **API キー・トークン・パスワード・`.env` の中身・個人のフルパスや機密ファイル内容** を絶対に貼らないでください。
- 脆弱性（パストラバーサル、XSS、機密漏えいなど）を見つけた場合は、公開 Issue へ詳細を投稿する前にメンテナへ非公開での連絡をご検討ください。

## 2. Issue の起票方法

GitHub の **Issues** タブから、以下のテンプレートを選んで投稿してください（日本語・英語どちらでも構いません。原則は日本語で記述しています）。

- **バグ報告（Bug Report）**: 再現手順、期待する動作、実際の動作、環境（Windows / WebView2 / Saku² バージョン等）を記載してください。
- **機能提案（Feature Request）**: 解決したい課題、最小の提案内容、代替案やスコープ外（やらなくてよいこと）を記載してください。
- **既存 Issue の重複確認**: 投稿前に [Open Issues](https://github.com/r-mutax/saku2/issues) を軽く確認し、関連する Issue 番号（例: `#10`）があれば本文に記載してください。

### 設計上あらかじめ対象外としているもの（Non-Goals）

以下のような変更は、軽量性・安全性の観点から原則採用していません。

- テーママーケットプレイス・カスタムテーマ編集（ライト / ダーク固定 2 択）
- 汎用 JS プラグイン機構・オンライン自動ダウンロード（CSP は `connect-src 'none'`）
- バイナリ編集・`10 MiB` 超の巨大ファイル・外部常駐サーバーの同梱

## 3. 開発・Pull Request の手順

環境構築・ディレクトリ構成・コーディング規約の詳細は [docs/development.md](./docs/development.md) および [docs/architecture.md](./docs/architecture.md) を参照してください。

1. リポジトリをフォークし、ブランチを作成します。
2. 変更は小さく保ち、1 PR で 1 つの目的に絞ってください。
3. 以下のプロジェクト規約を守ってください。
   - **Node `v24` `strip` モード整合**: `enum` / `namespace` / parameter properties は使わず、相対 import には `.ts` 拡張子、型 import には `import type` を明記する。
   - **セキュリティ境界**: 動的 DOM は `document.createElement` + `textContent` のみ（`innerHTML` 系 API 禁止）、汎用 `plugin-fs` / `plugin-shell` / `plugin-http` を追加しない、フロントエンドへ生パスを渡さない。
   - **テスト**: すべての単体テストはオフライン完結（外部通信なし）で書く。
4. PR 提出前にローカルで以下がすべて通ることを確認してください。

```powershell
npm run typecheck
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

> リリース用バイナリ（`saku2.exe`）を確認する場合は `cargo build --release` ではなく `npm run tauri:build` を使用してください。

## 4. ライセンス

本リポジトリへのコントリビューションは、[MIT License](./LICENSE) の下で提供されるものとみなします。
