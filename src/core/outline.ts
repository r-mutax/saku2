import { tokenize } from "./syntax/tokenizer.ts";
import { SYNTAX_MAX_BYTES } from "./syntax/types.ts";
import type { LanguagePack } from "./syntax/types.ts";

export type OutlineItemKind = "heading" | "section" | "symbol";

export interface OutlineItem {
  readonly label: string;
  readonly line: number;
  readonly offset: number;
  readonly level: number;
  readonly kind: OutlineItemKind;
}

export interface OutlineResult {
  readonly items: readonly OutlineItem[];
  readonly truncated: boolean;
}

export const MAX_OUTLINE_ITEMS = 500;

const RUST_DECL_KEYWORDS = new Set(["fn", "struct", "enum", "trait", "impl", "mod"]);
const TS_DECL_KEYWORDS = new Set(["function", "class", "interface", "type", "enum", "namespace"]);
const CPP_DECL_KEYWORDS = new Set(["class", "struct", "enum", "namespace"]);

function isAsciiIdentStart(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}

function isAsciiWhitespace(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13;
}

function isMarkdownName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown");
}

function buildLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLine1Based(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(1, hi + 1);
}

function extractMarkdownOutline(text: string): OutlineResult {
  const items: OutlineItem[] = [];
  let truncated = false;
  let fenceChar = 0;
  let fenceLen = 0;
  let cursor = 0;
  let line = 1;

  while (cursor <= text.length) {
    const nl = text.indexOf("\n", cursor);
    const rawEnd = nl === -1 ? text.length : nl;
    const lineEnd =
      rawEnd > cursor && text.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;

    let i = cursor;
    while (i < lineEnd && (text.charCodeAt(i) === 32 || text.charCodeAt(i) === 9)) {
      i++;
    }

    // コードフェンス ``` / ~~~ 内の `#` は見出しから除外
    if (i < lineEnd) {
      const ch = text.charCodeAt(i);
      if (ch === 96 || ch === 126) {
        let count = 0;
        while (i + count < lineEnd && text.charCodeAt(i + count) === ch) {
          count++;
        }
        if (count >= 3) {
          if (fenceChar === 0) {
            fenceChar = ch;
            fenceLen = count;
          } else if (fenceChar === ch && count >= fenceLen) {
            fenceChar = 0;
            fenceLen = 0;
          }
          if (nl === -1) break;
          cursor = nl + 1;
          line++;
          continue;
        }
      }
    }

    if (fenceChar === 0 && i < lineEnd && text.charCodeAt(i) === 35) {
      let hashes = 0;
      while (i + hashes < lineEnd && text.charCodeAt(i + hashes) === 35 && hashes <= 6) {
        hashes++;
      }
      if (
        hashes >= 1 &&
        hashes <= 6 &&
        i + hashes < lineEnd &&
        (text.charCodeAt(i + hashes) === 32 || text.charCodeAt(i + hashes) === 9)
      ) {
        const label = text.slice(i + hashes, lineEnd).trim();
        if (label) {
          if (items.length >= MAX_OUTLINE_ITEMS) {
            truncated = true;
            break;
          }
          items.push({
            label: label.slice(0, 80),
            line,
            offset: cursor,
            level: hashes - 1,
            kind: "heading",
          });
        }
      }
    }

    if (nl === -1) break;
    cursor = nl + 1;
    line++;
  }

  return { items, truncated };
}

function getDeclKeywordSet(packId: string): ReadonlySet<string> | null {
  if (packId === "rust") return RUST_DECL_KEYWORDS;
  if (packId === "typescript") return TS_DECL_KEYWORDS;
  if (packId === "cpp") return CPP_DECL_KEYWORDS;
  return null;
}

function readNextWordInPlain(text: string, start: number, end: number): string | null {
  let i = start;
  while (i < end && isAsciiWhitespace(text.charCodeAt(i))) {
    i++;
  }
  if (i >= end || !isAsciiIdentStart(text.charCodeAt(i))) return null;
  const wordStart = i;
  i++;
  while (i < end) {
    const ch = text.charCodeAt(i);
    if (
      isAsciiIdentStart(ch) ||
      (ch >= 48 && ch <= 57) // 0-9
    ) {
      i++;
    } else {
      break;
    }
  }
  return text.slice(wordStart, i);
}

function extractPackOutline(text: string, pack: LanguagePack): OutlineResult {
  const tokenized = tokenize(text, pack);
  if (!tokenized.ok) {
    return { items: [], truncated: true };
  }
  const lineStarts = buildLineStarts(text);
  const items: OutlineItem[] = [];
  let truncated = false;

  if (pack.id === "ini") {
    for (let i = 0; i < tokenized.tokens.length; i++) {
      const token = tokenized.tokens[i];
      if (token.kind !== "type") continue;
      if (items.length >= MAX_OUTLINE_ITEMS) {
        truncated = true;
        break;
      }
      items.push({
        label: text.slice(token.start, token.end).slice(0, 80),
        line: offsetToLine1Based(lineStarts, token.start),
        offset: token.start,
        level: 0,
        kind: "section",
      });
    }
    return { items, truncated };
  }

  const declKeywords = getDeclKeywordSet(pack.id);
  if (!declKeywords) {
    return { items: [], truncated: false };
  }

  const tokens = tokenized.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind !== "keyword") continue;
    const kw = text.slice(token.start, token.end);
    if (!declKeywords.has(kw)) continue;

    // 次に来る識別子名を取得（コメント・文字列トークン内は tokenize により自動除外済み）
    let j = i + 1;
    let symbolName: string | null = null;
    while (j < tokens.length) {
      const next = tokens[j];
      const nextText = text.slice(next.start, next.end);
      if (next.kind === "plain") {
        const trimmed = nextText.trim();
        if (trimmed.length === 0) {
          j++;
          continue;
        }
        symbolName = readNextWordInPlain(text, next.start, next.end);
        break;
      }
      // Rust の `impl Foo` / `fn` 後などに `type` トークン（例: `String`, `Result`）や `class` 名が来る場合
      if (next.kind === "type" || (kw === "enum" && next.kind === "keyword" && nextText === "class")) {
        if (kw === "enum" && nextText === "class") {
          j++;
          continue;
        }
        symbolName = nextText;
        break;
      }
      break;
    }

    if (!symbolName) continue;
    if (items.length >= MAX_OUTLINE_ITEMS) {
      truncated = true;
      break;
    }
    items.push({
      label: `${kw} ${symbolName}`.slice(0, 80),
      line: offsetToLine1Based(lineStarts, token.start),
      offset: token.start,
      level: 0,
      kind: "symbol",
    });
  }

  return { items, truncated };
}

/**
 * 非正規表現のアウトライン抽出（ReDoS 安全）。
 * - Markdown: フェンスコード除外の見出し抽出
 * - INI / Rust / TS / C++: 既存 `tokenize()` を流用しコメント・文字列内の擬似宣言を除外
 */
export function extractOutline(
  text: string,
  fileName: string,
  pack: LanguagePack | null,
): OutlineResult {
  if (text.length === 0) {
    return { items: [], truncated: false };
  }
  if (text.length > SYNTAX_MAX_BYTES) {
    return { items: [], truncated: true };
  }
  if (isMarkdownName(fileName)) {
    return extractMarkdownOutline(text);
  }
  if (pack) {
    return extractPackOutline(text, pack);
  }
  return { items: [], truncated: false };
}
