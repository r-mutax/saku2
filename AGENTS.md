# Saku² Repository Guidelines

- **Issue Backend**: `gh`
- **Architecture**: Tauri v2 + TypeScript / Vite (Windows 11)
- **Language**: Write issue/PR prose in Japanese; keep identifiers, paths, CLI flags, and structured markers in English.

## Core Invariants
- Node `v24.13.0` `strip` mode: `erasableSyntaxOnly: true`, `allowImportingTsExtensions: true`, `verbatimModuleSyntax: true` (no `enum` / `namespace` / parameter properties; explicit `.ts` extensions; `import type` for types).
- Security: strict CSP (`connect-src 'none'`), no generic `plugin-fs` / `plugin-shell` / `plugin-http`, opaque IPC handles only (no raw paths from frontend), dynamic DOM via `textContent` only (`innerHTML` forbidden).
- Verification: all unit tests must run offline with zero live network calls.

## Commands
- `npm run typecheck`
- `npm test`
- `npm run build`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- `npm run tauri:build` (embeds `dist/` via `custom-protocol`)
