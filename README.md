# Saku²

軽量自作テキストエディタ（Windows 11 / Tauri v2 + TypeScript / Vite）。

## コンセプト
- **軽さ**: サクラエディタ〜VSCode の間の軽快さ。
- **拡張せず本体を育てる**: プラグイン機構・カスタムテーマ編集は持たず、シンプルな本体を直接開発する。
- **主な機能**:
  - タブ管理（最大 `16` タブ）・UTF-8（BOM/CRLF・LF 維持）・上限 `10 MiB`
  - ブランチ対応 Undo / Redo（リーフ最大 `10` 本 / `200` ノード / 差分合計 `5 MiB`）
  - 埋め込みターミナル（`portable-pty` / `powershell.exe -NoLogo -NoProfile`）
  - 日本語 / 英語メニュー即時切替（`ja` / `en`）・ライト / ダーク 2 択切替
  - 安全な Markdown プレビュー（AST → DOM 直接生成、`innerHTML` 禁止）
  - 案 A1 レイアウト（広々ドラッグタイトルバー・軽量左右 2 分割・折り返しなし行番号）

## コーディング規約（Node `v24.13.0` `strip` モード整合）
- `tsconfig.json` で `erasableSyntaxOnly: true` / `allowImportingTsExtensions: true` / `verbatimModuleSyntax: true` を有効化している。
- `enum` / `namespace` / parameter properties は禁止（`as const` オブジェクトとユニオン型を使う）。
- 相対 import には必ず `.ts` 拡張子を明記する。
- 型のみの import は必ず `import type` を使う。
- 動的 DOM 描画は `textContent` 限定（`innerHTML` / `outerHTML` / `insertAdjacentHTML` 禁止）。
- 単体テストはオフライン完結（外部通信・ライブ API 呼び出し禁止）。

## コマンド
- `npm run typecheck` — TypeScript 型チェック（`tsc --noEmit`）
- `npm test` — オフライン単体テスト（`node --test`）
- `npm run build` — Vite フロントエンドビルド
- `npm run dev` — Vite 開発サーバー
