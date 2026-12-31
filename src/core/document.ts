export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export type LineEnding = "CRLF" | "LF";

export interface DecodedDocument {
  readonly text: string;
  readonly hasBom: boolean;
  readonly lineEnding: LineEnding;
}

export type DecodeResult =
  | { readonly ok: true; readonly document: DecodedDocument }
  | { readonly ok: false; readonly reason: "too_large" | "binary_nul" | "invalid_utf8" };

const textEncoder = new TextEncoder();
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function getUtf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

export function wouldExceedFileLimit(text: string, maxBytes = MAX_FILE_BYTES): boolean {
  return getUtf8ByteLength(text) > maxBytes;
}

/**
 * エンコード後（BOM・CRLF 変換込み）のバイト長が上限を超えるか判定する。
 */
export function wouldExceedEncodedLimit(
  text: string,
  options: { readonly hasBom: boolean; readonly lineEnding: LineEnding },
  maxBytes = MAX_FILE_BYTES,
): boolean {
  const normalized = normalizeLineEndings(text, options.lineEnding);
  const bomBytes = options.hasBom ? 3 : 0;
  return bomBytes + getUtf8ByteLength(normalized) > maxBytes;
}

/**
 * 改行コード判定。
 * - 混在時は件数の多い方を採用（同数の場合は `"CRLF"`）。
 * - 改行を含まない場合は `"LF"`。
 * - 単独 `\r` はカウントせず、`normalizeLineEndings` で変換対象とする。
 */
export function detectLineEnding(text: string): LineEnding {
  let crlfCount = 0;
  let lfCount = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 10) {
      if (i > 0 && text.charCodeAt(i - 1) === 13) {
        crlfCount++;
      } else {
        lfCount++;
      }
    }
  }
  if (crlfCount === 0 && lfCount === 0) return "LF";
  return crlfCount >= lfCount ? "CRLF" : "LF";
}

export function normalizeLineEndings(text: string, target: LineEnding): string {
  const lfOnly = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return target === "CRLF" ? lfOnly.replace(/\n/g, "\r\n") : lfOnly;
}

/**
 * 厳格 UTF-8 デコード。
 * - `10 MiB` 超過、NUL バイト（`0x00`）混入、不正 UTF-8 バイト列は一律読み込み拒否。
 * - BOM は保存時復元用に `hasBom` へ保持し、編集本文からは分離する。
 */
export function decodeUtf8Document(bytes: Uint8Array, maxBytes = MAX_FILE_BYTES): DecodeResult {
  if (bytes.byteLength > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  for (let i = 0; i < bytes.byteLength; i++) {
    if (bytes[i] === 0x00) {
      return { ok: false, reason: "binary_nul" };
    }
  }
  const hasBom =
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf;
  const payload = hasBom ? bytes.subarray(3) : bytes;

  let text: string;
  try {
    text = strictUtf8Decoder.decode(payload);
  } catch {
    return { ok: false, reason: "invalid_utf8" };
  }

  return {
    ok: true,
    document: {
      text,
      hasBom,
      lineEnding: detectLineEnding(text),
    },
  };
}

export function encodeUtf8Document(
  text: string,
  options: { readonly hasBom: boolean; readonly lineEnding: LineEnding },
): Uint8Array {
  const normalized = normalizeLineEndings(text, options.lineEnding);
  const body = textEncoder.encode(normalized);
  if (!options.hasBom) return body;
  const out = new Uint8Array(3 + body.byteLength);
  out[0] = 0xef;
  out[1] = 0xbb;
  out[2] = 0xbf;
  out.set(body, 3);
  return out;
}
