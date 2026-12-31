import {
  MAX_LINE_CHARS,
  MAX_TOKENS,
  PACK_LIMITS,
  SYNTAX_MAX_BYTES,
} from "./types.ts";
import type {
  BlockCommentDelimiter,
  LanguagePack,
  SectionHeaderDelimiter,
  SyntaxToken,
  TokenKind,
  TokenizeResult,
  ValidatePackResult,
} from "./types.ts";

const RESERVED_IDS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "plain",
  "text",
  "none",
  "default",
  "all",
]);

const FORBIDDEN_FIELDS = new Set([
  "color",
  "colors",
  "colour",
  "css",
  "style",
  "styles",
  "theme",
  "themes",
  "background",
  "foreground",
  "fg",
  "bg",
  "regex",
  "regexp",
  "pattern",
  "patterns",
  "match",
  "beginmatch",
  "endmatch",
  "grammar",
  "script",
  "code",
  "fn",
  "func",
  "function",
  "eval",
  "html",
  "innerhtml",
]);

interface CompiledPack {
  readonly keywords: ReadonlySet<string>;
  readonly types: ReadonlySet<string>;
  readonly lineComments: readonly string[];
  readonly blockComments: readonly BlockCommentDelimiter[];
  readonly stringDelimiters: readonly string[];
  readonly escapeChar: string | null;
  readonly sectionHeader: SectionHeaderDelimiter | null;
  readonly caseInsensitiveKeywords: boolean;
  readonly numberLiteral: boolean;
}

const compiledCache = new WeakMap<LanguagePack, CompiledPack>();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAsciiLower(ch: number): boolean {
  return ch >= 97 && ch <= 122;
}

function isAsciiUpper(ch: number): boolean {
  return ch >= 65 && ch <= 90;
}

function isAsciiDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function isHexDigit(ch: number): boolean {
  return isAsciiDigit(ch) || (ch >= 65 && ch <= 70) || (ch >= 97 && ch <= 102);
}

function isIdentStart(ch: number): boolean {
  return isAsciiLower(ch) || isAsciiUpper(ch) || ch === 95; // _
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || isAsciiDigit(ch);
}

function isWhitespace(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13;
}

function isValidPackId(id: string): boolean {
  if (id.length === 0 || id.length > PACK_LIMITS.maxIdLength) return false;
  if (RESERVED_IDS.has(id)) return false;
  const first = id.charCodeAt(0);
  if (!isAsciiLower(first) && !isAsciiDigit(first)) return false;
  for (let i = 1; i < id.length; i++) {
    const ch = id.charCodeAt(i);
    if (!isAsciiLower(ch) && !isAsciiDigit(ch) && ch !== 45 && ch !== 95) {
      return false;
    }
  }
  return true;
}

function isValidExtension(ext: string): boolean {
  if (ext.length < 2 || ext.length > PACK_LIMITS.maxExtensionLength) return false;
  if (ext.charCodeAt(0) !== 46) return false; // '.'
  for (let i = 1; i < ext.length; i++) {
    const ch = ext.charCodeAt(i);
    if (ch <= 32 || ch === 127 || ch === 47 || ch === 92) return false;
  }
  return true;
}

function validateStringArray(
  value: unknown,
  field: string,
  maxItems: number,
  maxItemLength: number,
  extraCheck?: (item: string) => boolean,
): { readonly ok: true; readonly items: string[] } | { readonly ok: false; readonly reason: string } {
  if (!Array.isArray(value)) {
    return { ok: false, reason: `${field}: expected array` };
  }
  if (value.length > maxItems) {
    return { ok: false, reason: `${field}: too many entries` };
  }
  const items: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "string" || item.length === 0 || item.length > maxItemLength) {
      return { ok: false, reason: `${field}[${i}]: invalid string` };
    }
    if (extraCheck && !extraCheck(item)) {
      return { ok: false, reason: `${field}[${i}]: rejected value` };
    }
    items.push(item);
  }
  return { ok: true, items };
}

function validateBlockComments(
  value: unknown,
):
  | { readonly ok: true; readonly items: BlockCommentDelimiter[] }
  | { readonly ok: false; readonly reason: string } {
  if (!Array.isArray(value)) {
    return { ok: false, reason: "blockComments: expected array" };
  }
  if (value.length > PACK_LIMITS.maxBlockComments) {
    return { ok: false, reason: "blockComments: too many entries" };
  }
  const items: BlockCommentDelimiter[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i];
    if (!isPlainRecord(entry)) {
      return { ok: false, reason: `blockComments[${i}]: expected object` };
    }
    for (const key of Object.keys(entry)) {
      if (FORBIDDEN_FIELDS.has(key.toLowerCase())) {
        return { ok: false, reason: `blockComments[${i}]: forbidden field "${key}"` };
      }
    }
    const open = entry.open;
    const close = entry.close;
    if (
      typeof open !== "string" ||
      open.length === 0 ||
      open.length > PACK_LIMITS.maxCommentDelimiterLength ||
      typeof close !== "string" ||
      close.length === 0 ||
      close.length > PACK_LIMITS.maxCommentDelimiterLength
    ) {
      return { ok: false, reason: `blockComments[${i}]: invalid delimiter` };
    }
    items.push({ open, close });
  }
  return { ok: true, items };
}

/**
 * データ駆動言語パックを検証し、未知フィールドを落とした正規化済みコピーを返す。
 * 色・CSS・正規表現・コード実行系のフィールドは即拒否する。
 */
export function validateLanguagePack(input: unknown): ValidatePackResult {
  if (!isPlainRecord(input)) {
    return { ok: false, reason: "pack: expected plain object" };
  }
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_FIELDS.has(key.toLowerCase())) {
      return { ok: false, reason: `pack: forbidden field "${key}"` };
    }
  }

  const id = input.id;
  if (typeof id !== "string" || !isValidPackId(id)) {
    return { ok: false, reason: "id: invalid pack identifier" };
  }

  const name = input.name;
  if (typeof name !== "string" || name.length === 0 || name.length > PACK_LIMITS.maxNameLength) {
    return { ok: false, reason: "name: invalid display name" };
  }

  const extensions = validateStringArray(
    input.extensions,
    "extensions",
    PACK_LIMITS.maxExtensions,
    PACK_LIMITS.maxExtensionLength,
    isValidExtension,
  );
  if (!extensions.ok) return extensions;
  if (extensions.items.length === 0) {
    return { ok: false, reason: "extensions: must not be empty" };
  }

  const keywords = validateStringArray(
    input.keywords,
    "keywords",
    PACK_LIMITS.maxKeywords,
    PACK_LIMITS.maxWordLength,
  );
  if (!keywords.ok) return keywords;

  const types = validateStringArray(
    input.types,
    "types",
    PACK_LIMITS.maxTypes,
    PACK_LIMITS.maxWordLength,
  );
  if (!types.ok) return types;

  const lineComments = validateStringArray(
    input.lineComments,
    "lineComments",
    PACK_LIMITS.maxLineComments,
    PACK_LIMITS.maxCommentDelimiterLength,
  );
  if (!lineComments.ok) return lineComments;

  const blockComments = validateBlockComments(input.blockComments);
  if (!blockComments.ok) return blockComments;

  const stringDelimiters = validateStringArray(
    input.stringDelimiters,
    "stringDelimiters",
    PACK_LIMITS.maxStringDelimiters,
    PACK_LIMITS.maxStringDelimiterLength,
  );
  if (!stringDelimiters.ok) return stringDelimiters;

  let escapeChar: string | undefined;
  if (input.escapeChar !== undefined) {
    if (typeof input.escapeChar !== "string" || input.escapeChar.length !== 1) {
      return { ok: false, reason: "escapeChar: expected single character" };
    }
    escapeChar = input.escapeChar;
  }

  let sectionHeader: SectionHeaderDelimiter | undefined;
  if (input.sectionHeader !== undefined) {
    if (!isPlainRecord(input.sectionHeader)) {
      return { ok: false, reason: "sectionHeader: expected object" };
    }
    for (const key of Object.keys(input.sectionHeader)) {
      if (FORBIDDEN_FIELDS.has(key.toLowerCase())) {
        return { ok: false, reason: `sectionHeader: forbidden field "${key}"` };
      }
    }
    const open = input.sectionHeader.open;
    const close = input.sectionHeader.close;
    if (
      typeof open !== "string" ||
      open.length === 0 ||
      open.length > PACK_LIMITS.maxSectionDelimiterLength ||
      typeof close !== "string" ||
      close.length === 0 ||
      close.length > PACK_LIMITS.maxSectionDelimiterLength
    ) {
      return { ok: false, reason: "sectionHeader: invalid delimiter" };
    }
    sectionHeader = { open, close };
  }

  let caseInsensitiveKeywords: boolean | undefined;
  if (input.caseInsensitiveKeywords !== undefined) {
    if (typeof input.caseInsensitiveKeywords !== "boolean") {
      return { ok: false, reason: "caseInsensitiveKeywords: expected boolean" };
    }
    caseInsensitiveKeywords = input.caseInsensitiveKeywords;
  }

  let numberLiteral: boolean | undefined;
  if (input.numberLiteral !== undefined) {
    if (typeof input.numberLiteral !== "boolean") {
      return { ok: false, reason: "numberLiteral: expected boolean" };
    }
    numberLiteral = input.numberLiteral;
  }

  const pack: LanguagePack = {
    id,
    name,
    extensions: extensions.items.map((ext) => ext.toLowerCase()),
    keywords: keywords.items,
    types: types.items,
    lineComments: lineComments.items,
    blockComments: blockComments.items,
    stringDelimiters: stringDelimiters.items,
    ...(escapeChar !== undefined ? { escapeChar } : {}),
    ...(sectionHeader !== undefined ? { sectionHeader } : {}),
    ...(caseInsensitiveKeywords !== undefined ? { caseInsensitiveKeywords } : {}),
    ...(numberLiteral !== undefined ? { numberLiteral } : {}),
  };

  return { ok: true, pack };
}

function compilePack(pack: LanguagePack): CompiledPack {
  const cached = compiledCache.get(pack);
  if (cached) return cached;

  const caseInsensitiveKeywords = pack.caseInsensitiveKeywords === true;
  const normalize = (w: string): string => (caseInsensitiveKeywords ? w.toLowerCase() : w);

  const compiled: CompiledPack = {
    keywords: new Set(pack.keywords.map(normalize)),
    types: new Set(pack.types.map(normalize)),
    lineComments: [...pack.lineComments].sort((a, b) => b.length - a.length),
    blockComments: [...pack.blockComments].sort((a, b) => b.open.length - a.open.length),
    stringDelimiters: [...pack.stringDelimiters].sort((a, b) => b.length - a.length),
    escapeChar: pack.escapeChar ?? null,
    sectionHeader: pack.sectionHeader ?? null,
    caseInsensitiveKeywords,
    numberLiteral: pack.numberLiteral !== false,
  };
  compiledCache.set(pack, compiled);
  return compiled;
}

/**
 * 文字列の UTF-8 バイト長を割り当てゼロで計算する。
 */
function computeUtf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function exceedsMaxLineChars(text: string, maxChars: number): boolean {
  let lineLen = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 10 || ch === 13) {
      lineLen = 0;
    } else {
      lineLen++;
      if (lineLen > maxChars) return true;
    }
  }
  return false;
}

function startsWithAt(text: string, index: number, needle: string): boolean {
  if (needle.length === 0 || index + needle.length > text.length) return false;
  for (let i = 0; i < needle.length; i++) {
    if (text.charCodeAt(index + i) !== needle.charCodeAt(i)) return false;
  }
  return true;
}

function readNumberEnd(text: string, start: number): number {
  let i = start;
  const len = text.length;
  if (text.charCodeAt(i) === 48 && i + 1 < len) {
    const prefix = text.charCodeAt(i + 1);
    if (prefix === 120 || prefix === 88) {
      // 0x / 0X
      i += 2;
      while (i < len && (isHexDigit(text.charCodeAt(i)) || text.charCodeAt(i) === 95)) {
        i++;
      }
      return i;
    }
    if (prefix === 98 || prefix === 66) {
      // 0b / 0B
      i += 2;
      while (
        i < len &&
        (text.charCodeAt(i) === 48 || text.charCodeAt(i) === 49 || text.charCodeAt(i) === 95)
      ) {
        i++;
      }
      return i;
    }
    if (prefix === 111 || prefix === 79) {
      // 0o / 0O
      i += 2;
      while (
        i < len &&
        ((text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 55) || text.charCodeAt(i) === 95)
      ) {
        i++;
      }
      return i;
    }
  }

  while (i < len && (isAsciiDigit(text.charCodeAt(i)) || text.charCodeAt(i) === 95)) {
    i++;
  }
  // Rust のレンジ演算子 `..` を小数点として誤消費しない
  if (
    i < len &&
    text.charCodeAt(i) === 46 &&
    i + 1 < len &&
    text.charCodeAt(i + 1) !== 46 &&
    isAsciiDigit(text.charCodeAt(i + 1))
  ) {
    i++;
    while (i < len && (isAsciiDigit(text.charCodeAt(i)) || text.charCodeAt(i) === 95)) {
      i++;
    }
  }
  if (i < len && (text.charCodeAt(i) === 101 || text.charCodeAt(i) === 69)) {
    let exp = i + 1;
    if (exp < len && (text.charCodeAt(exp) === 43 || text.charCodeAt(exp) === 45)) {
      exp++;
    }
    if (exp < len && isAsciiDigit(text.charCodeAt(exp))) {
      i = exp;
      while (i < len && (isAsciiDigit(text.charCodeAt(i)) || text.charCodeAt(i) === 95)) {
        i++;
      }
    }
  }
  return i;
}

/**
 * 正規表現ゼロの O(n) 状態機械トークナイザ。
 * バイト数・トークン数・単一行長の上限超過時はフォールバック理由を返し、不完全な部分色分けを残さない。
 */
export function tokenize(text: string, pack: LanguagePack): TokenizeResult {
  if (text.length > SYNTAX_MAX_BYTES) {
    return { ok: false, reason: "too_many_bytes" };
  }
  // UTF-16 の 1 コードユニットは UTF-8 で最大 3 バイト（サロゲートペアは 2 ユニットで 4 バイト）。
  // 閾値の 1/3 を超えた場合のみ正確な UTF-8 バイト長を計算する。
  if (text.length > SYNTAX_MAX_BYTES / 3 && computeUtf8ByteLength(text) > SYNTAX_MAX_BYTES) {
    return { ok: false, reason: "too_many_bytes" };
  }
  if (exceedsMaxLineChars(text, MAX_LINE_CHARS)) {
    return { ok: false, reason: "line_too_long" };
  }
  if (text.length === 0) {
    return { ok: true, tokens: [] };
  }

  const compiled = compilePack(pack);
  const tokens: { kind: TokenKind; start: number; end: number }[] = [];

  const push = (kind: TokenKind, start: number, end: number): boolean => {
    if (start >= end) return true;
    const last = tokens.length > 0 ? tokens[tokens.length - 1] : undefined;
    if (last && last.kind === kind && (kind === "plain" || kind === "punct") && last.end === start) {
      last.end = end;
      return true;
    }
    if (tokens.length >= MAX_TOKENS) {
      return false;
    }
    tokens.push({ kind, start, end });
    return true;
  };

  const escapeCode = compiled.escapeChar ? compiled.escapeChar.charCodeAt(0) : -1;
  const len = text.length;
  let i = 0;
  let atLineContentStart = true;

  while (i < len) {
    const ch = text.charCodeAt(i);

    // 空白・改行は plain として連続結合する
    if (isWhitespace(ch)) {
      const start = i;
      while (i < len && isWhitespace(text.charCodeAt(i))) {
        const wc = text.charCodeAt(i);
        if (wc === 10 || wc === 13) {
          atLineContentStart = true;
        }
        i++;
      }
      if (!push("plain", start, i)) {
        return { ok: false, reason: "too_many_tokens" };
      }
      continue;
    }

    // 行頭セクション見出し（INI の [section] 等）
    if (
      atLineContentStart &&
      compiled.sectionHeader &&
      startsWithAt(text, i, compiled.sectionHeader.open)
    ) {
      const start = i;
      const openLen = compiled.sectionHeader.open.length;
      const close = compiled.sectionHeader.close;
      let j = i + openLen;
      let found = false;
      while (j < len) {
        const sc = text.charCodeAt(j);
        if (sc === 10 || sc === 13) break;
        if (startsWithAt(text, j, close)) {
          j += close.length;
          found = true;
          break;
        }
        j++;
      }
      if (found) {
        if (!push("type", start, j)) {
          return { ok: false, reason: "too_many_tokens" };
        }
        i = j;
        atLineContentStart = false;
        continue;
      }
    }

    atLineContentStart = false;

    // ブロックコメント
    let matchedBlock: BlockCommentDelimiter | null = null;
    for (let b = 0; b < compiled.blockComments.length; b++) {
      const delim = compiled.blockComments[b];
      if (startsWithAt(text, i, delim.open)) {
        matchedBlock = delim;
        break;
      }
    }
    if (matchedBlock) {
      const start = i;
      i += matchedBlock.open.length;
      while (i < len) {
        if (startsWithAt(text, i, matchedBlock.close)) {
          i += matchedBlock.close.length;
          break;
        }
        i++;
      }
      if (!push("comment", start, i)) {
        return { ok: false, reason: "too_many_tokens" };
      }
      continue;
    }

    // 行コメント
    let matchedLine: string | null = null;
    for (let l = 0; l < compiled.lineComments.length; l++) {
      const delim = compiled.lineComments[l];
      if (startsWithAt(text, i, delim)) {
        matchedLine = delim;
        break;
      }
    }
    if (matchedLine) {
      const start = i;
      i += matchedLine.length;
      while (i < len) {
        const lc = text.charCodeAt(i);
        if (lc === 10 || lc === 13) break;
        i++;
      }
      if (!push("comment", start, i)) {
        return { ok: false, reason: "too_many_tokens" };
      }
      continue;
    }

    // 文字列リテラル
    let matchedString: string | null = null;
    for (let s = 0; s < compiled.stringDelimiters.length; s++) {
      const delim = compiled.stringDelimiters[s];
      if (startsWithAt(text, i, delim)) {
        matchedString = delim;
        break;
      }
    }
    if (matchedString) {
      const start = i;
      i += matchedString.length;
      while (i < len) {
        const sc = text.charCodeAt(i);
        if (escapeCode !== -1 && sc === escapeCode) {
          i += 2;
          continue;
        }
        if (startsWithAt(text, i, matchedString)) {
          i += matchedString.length;
          break;
        }
        i++;
      }
      if (!push("string", start, Math.min(i, len))) {
        return { ok: false, reason: "too_many_tokens" };
      }
      continue;
    }

    // 数値リテラル
    if (compiled.numberLiteral && isAsciiDigit(ch)) {
      const start = i;
      i = readNumberEnd(text, i);
      if (!push("number", start, i)) {
        return { ok: false, reason: "too_many_tokens" };
      }
      continue;
    }

    // 識別子 / キーワード / 型
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(text.charCodeAt(i))) {
        i++;
      }
      const raw = text.slice(start, i);
      const key = compiled.caseInsensitiveKeywords ? raw.toLowerCase() : raw;
      const kind: TokenKind = compiled.keywords.has(key)
        ? "keyword"
        : compiled.types.has(key)
          ? "type"
          : "plain";
      if (!push(kind, start, i)) {
        return { ok: false, reason: "too_many_tokens" };
      }
      continue;
    }

    // ASCII 記号は punct、非 ASCII 文字は plain
    const kind: TokenKind = ch >= 33 && ch <= 126 ? "punct" : "plain";
    if (!push(kind, i, i + 1)) {
      return { ok: false, reason: "too_many_tokens" };
    }
    i++;
  }

  return { ok: true, tokens };
}

export type { SyntaxToken };
