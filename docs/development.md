# 開発者ガイド（Development Guide）

Saku² のビルド・テスト・コーディング規約・セキュリティ方針をまとめます。

## 開発環境（前提）

- Windows 11
- Node.js `24`（TypeScript の型ストリッピングをテスト実行で利用）
- Rust `stable`（`x86_64-pc-windows-msvc`）
- Visual Studio 2022 Build Tools（`VCTools` ワークロード）
- Microsoft Edge WebView2 Runtime

## よく使うコマンド

```powershell
# 依存パッケージ導入
npm ci

# 型チェック（tsc --noEmit）
npm run typecheck

# フロントエンド単体テスト（オフライン完結）
npm test

# フロントエンドビルド（dist/ を生成）
npm run build

# Rust 単体テスト（事前に npm run build で dist/ が必要）
cargo test --manifest-path src-tauri/Cargo.toml

# デスクトップ開発起動
npm run tauri:dev

# リリース単体バイナリ生成（src-tauri/target/release/saku2.exe）
npm run tauri:build
```

> **注意**: `cargo build --release` を直接実行すると Tauri の `custom-protocol` が有効にならず `http://localhost:1420` を参照しにいってしまいます。リリース exe 生成には必ず **`npm run tauri:build`** を使ってください。

## コーディング規約（Node 24 `strip` モード整合）

- `tsconfig.json` で `erasableSyntaxOnly: true` / `allowImportingTsExtensions: true` / `verbatimModuleSyntax: true` / `strict: true` を有効化しています。
- `enum` / `namespace` / parameter properties は使わず、`as const` オブジェクトとユニオン型を使用します。
- 相対 import には必ず `.ts` 拡張子を明記します（例: `import { foo } from "./foo.ts";`）。
- 型のみの import は必ず `import type` を使います。
- 動的 DOM 描画は `document.createElement` + `textContent` のみを使用し、`innerHTML` / `outerHTML` / `insertAdjacentHTML` は禁止します。
- すべての単体テストはオフライン完結（ライブ外部ネットワーク・課金 API 呼び出し禁止）とします。

## ディレクトリ構成

```text
saku2/
├─ .github/workflows/ci.yml   # Windows CI（Node 24 + Rust stable）
├─ docs/                      # 開発ガイド・設計書
├─ src/
│  ├─ core/                   # UI 非依存の純 TypeScript ロジックと単体テスト
│  ├─ i18n/                   # 日本語 / 英語辞書と検証テスト
│  ├─ ui/                     # DOM コンポーネント（textContent 限定）
│  ├─ main.ts                 # アプリ本体オーケストレーション
│  └─ styles.css              # ライト / ダーク CSS 変数とレイアウト
└─ src-tauri/
   ├─ capabilities/default.json  # 最小権限 ACL（汎用 fs/shell/http なし）
   ├─ icons/icon.ico             # Windows アプリアイコン
   ├─ src/
   │  ├─ main.rs                 # Tauri 初期化・IPC 登録・終了清掃
   │  ├─ fs_ops.rs               # ファイル / フォルダ I/O・認可・原子保存
   │  └─ terminal.rs             # ConPTY (portable-pty) / Job Object 管理
   └─ tauri.conf.json            # CSP・ウィンドウ設定
```

## CI と Issue 運用

- **Issue 管理**: GitHub Issues（`gh` CLI）を使用します。
- **CI（`.github/workflows/ci.yml`）**: `windows-latest` 上で `npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `cargo test --manifest-path src-tauri/Cargo.toml` を実行します（`permissions: contents: read`、`timeout-minutes: 15`）。
- **公開対象外**: `consider/`・`mockups/`・`issues/`・`.env`・ビルド成果物は `.gitignore` で除外しています。
