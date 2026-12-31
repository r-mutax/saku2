# ソフトウェア設計書（Architecture Overview）

Saku² の全体像と、フロントエンド・Rust バックエンド間の責務境界をまとめた概要設計書です。

## 1. 全体ブロック図

```mermaid
flowchart LR
    subgraph UI["フロントエンド (WebView2 / TypeScript + Vite)"]
        Main["Saku2App (src/main.ts)"]
        Views["UI パネル群 (src/ui/*)"]
        Core["純 TS コア (src/core/*)"]
        I18N["i18n (ja / en)"]
        Store["localStorage (言語 / 配色 / 端末高さ)"]
    end

    subgraph IPC["Tauri IPC (厳格 CSP / 最小 capabilities)"]
        Cmd["型付きコマンド + イベント"]
    end

    subgraph Rust["バックエンド (Rust / Tauri v2)"]
        FsOps["fs_ops.rs (不透明ハンドル認可 / 原子保存 / 遅延ツリー)"]
        Term["terminal.rs (portable-pty / Job Object)"]
    end

    subgraph OS["Windows 11 OS"]
        FS["ローカルファイルシステム"]
        PS["powershell.exe -NoLogo -NoProfile"]
        Dlg["OS ネイティブダイアログ (rfd)"]
    end

    Main --> Views
    Main --> Core
    Main --> I18N
    Views --> Store
    Main <--> Cmd
    Views <--> Cmd
    Cmd <--> FsOps
    Cmd <--> Term
    FsOps --> Dlg
    FsOps --> FS
    Term --> PS
```

## 2. レイヤーごとの責務

| レイヤー | 主なモジュール | 役割 |
| :--- | :--- | :--- |
| **UI 層（`src/ui/*`）** | `editor-view.ts`, `menu-bar.ts`, `history-panel.ts`, `terminal-panel.ts`, `folder-tree.ts`, `markdown-preview.ts`, `settings-dialog.ts`, `shortcuts.ts` | DOM 描画（`textContent` 限定）・IME ガード・ショートカット・リサイズ・設定モーダル |
| **コア層（`src/core/*`）** | `branch-history.ts`, `document.ts`, `tabs.ts`, `markdown.ts`, `markdown-edit.ts`, `terminal-buffer.ts`, `terminal-layout.ts`, `terminal-history.ts`, `folder-tree-model.ts`, `sensitive-path.ts` | UI・OS 非依存の純粋ロジック。Node 24 の `node --test` で高速・オフライン検証 |
| **国際化（`src/i18n/*`）** | `ja.ts`, `en.ts`, `i18n.ts` | 型付きキー辞書による日本語 / 英語即時切替とキー一致テスト |
| **アプリ統合（`src/main.ts`）** | `Saku2App` | 案 A1 レイアウト、タブ・ペイン分割・履歴・ツリー・端末・IPC の接続 |
| **Rust FS 層（`fs_ops.rs`）** | `FsState` | ネイティブダイアログ起動、不透明ハンドル管理、パス検証、10 MiB 上限、原子保存、1 階層遅延列挙 |
| **Rust 端末層（`terminal.rs`）** | `TerminalState` | ConPTY 1 セッション管理、UTF-8 分断復元、64 KiB チャンク転送、終了時 Job Object 清掃 |

## 3. 主要なデータフロー（ファイルを開く・編集・保存）

```mermaid
sequenceDiagram
    participant U as ユーザー
    participant FE as フロントエンド (main.ts / core)
    participant RS as Rust (fs_ops.rs)
    participant OS as Windows FS / Dialog

    U->>FE: 「開く…」またはツリークリック
    FE->>RS: fs_open_dialog / fs_open_tree_file
    RS->>OS: ダイアログ / パス検証 (reparse・UNC・予約名・ADS 拒否)
    RS->>OS: 10 MiB 上限チェック付き読込
    RS-->>FE: file_id + display_name + bytes
    FE->>FE: UTF-8/NUL 検査・BOM/CRLF 判定・BranchHistory 初期化
    U->>FE: 編集（IME ガード + パッチ差分記録）
    U->>FE: 保存 (Ctrl+S)
    FE->>RS: fs_save(file_id, bytes)
    RS->>OS: 一時ファイル書込 -> sync_all -> 原子置換
    RS-->>FE: OK
    FE->>FE: markSaved (savedNodeId / savedLineEnding 同期)
```

## 4. セキュリティと軽量性の主な仕組み

1. **外部通信ゼロと最小権限**: `tauri.conf.json` で CSP `connect-src 'none'` を強制し、`capabilities/default.json` では汎用 `plugin-fs` / `plugin-shell` / `plugin-http` を有効化しません。
2. **不透明ハンドル認可（`file_id` / `root_id` / `entry_id`）**: フロントエンドから生パスを受け取らず、Rust 側がダイアログで承認した対象のみをハンドル照合で操作します。
3. **XSS 抑止**: すべての動的表示（ファイル名・端末出力・履歴プレビュー・Markdown プレビュー）を `document.createElement` + `textContent` のみで描画し、`innerHTML` 系 API を禁止しています。
4. **上限ガード（Bounds）**:
   - ファイル: 最大 `10 MiB`・最大 `16` タブ
   - ブランチ履歴: ベース共有のパッチ差分ツリー、リーフ `10` 本 / `200` ノード / 差分合計 `5 MiB`
   - フォルダツリー: 1 階層遅延読込（常駐監視なし）、走査 `2,000` / 返却 `500` / 深さ `8` / ルート内 `5,000` ハンドル
   - ターミナル: 転送 `64 KiB`/回、`2,000` 行 / `1 MiB`、単一行 `4,096` 文字、履歴メモリ上 `50` 件
   - Markdown: AST ノード上限 `10,000`、`http:` / `https:` リンクのみ許可
5. **機密ファイル保護**: `.env`, `.env.*`, `*.pem`, `*.key`, `*.pfx`, `id_rsa*`, `credentials.*`, `*secret*`, `*token*` を共通ルール（TS / Rust 同一テストフィクスチャ）で判定し、履歴プレビュー伏せ字化・ツリーバッジ表示を行います。
