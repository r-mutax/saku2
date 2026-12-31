const SENSITIVE_EXACT = new Set([".env"]);

const SENSITIVE_EXTENSIONS = [".pem", ".key", ".pfx"];

const SENSITIVE_PREFIXES = [".env.", "id_rsa", "credentials."];

const SENSITIVE_SUBSTRINGS = ["secret", "token"];

export const MASKED_PREVIEW = "••••••";

export function extractBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  let base = idx >= 0 ? normalized.slice(idx + 1) : normalized;
  // NTFS 代替データストリーム（ADS: 例 `.env:stream`, `foo.pem:$DATA`）を除去
  const colonIdx = base.indexOf(":");
  if (colonIdx >= 0) {
    base = base.slice(0, colonIdx);
  }
  // Windows の末尾ドット/空白の正規化
  return base.replace(/[. ]+$/, "");
}

/**
 * Windows 大文字小文字非区別で機密ファイル名を判定する。
 * Rust 側 `src-tauri/src/fs_ops.rs` と同一パターン表を維持すること。
 */
export function isSensitiveFileName(filePathOrName: string): boolean {
  const base = extractBaseName(filePathOrName).trim().toLowerCase();
  if (!base) return false;
  if (SENSITIVE_EXACT.has(base)) return true;
  if (SENSITIVE_EXTENSIONS.some((ext) => base.endsWith(ext))) return true;
  if (SENSITIVE_PREFIXES.some((prefix) => base.startsWith(prefix))) return true;
  if (SENSITIVE_SUBSTRINGS.some((sub) => base.includes(sub))) return true;
  return false;
}

export function formatHistoryPreview(
  rawText: string,
  filePathOrName: string | null | undefined,
  maxChars = 20,
): string {
  if (filePathOrName && isSensitiveFileName(filePathOrName)) {
    return MASKED_PREVIEW;
  }
  const singleLine = rawText.replace(/[\r\n\t]+/g, " ").trim();
  if (!singleLine) return "(empty)";
  return singleLine.length > maxChars
    ? singleLine.slice(0, maxChars) + "…"
    : singleLine;
}
