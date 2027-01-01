import type { SelectionRange } from "./types.ts";

export interface FindOptions {
  readonly caseSensitive: boolean;
  readonly wholeWord: boolean;
}

export interface FindMatch {
  readonly start: number;
  readonly end: number;
}

export interface FindMatchesResult {
  readonly matches: readonly FindMatch[];
  readonly truncated: boolean;
}

export interface ReplaceSingleResult {
  readonly text: string;
  readonly selection: SelectionRange;
}

export interface ReplaceAllResult {
  readonly text: string;
  readonly count: number;
  readonly truncated: boolean;
}

export const DEFAULT_MAX_FIND_MATCHES = 5_000;

function isWordChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function passesWholeWord(text: string, start: number, end: number): boolean {
  if (start > 0 && isWordChar(text.charCodeAt(start - 1))) {
    return false;
  }
  if (end < text.length && isWordChar(text.charCodeAt(end))) {
    return false;
  }
  return true;
}

/**
 * 正規表現を使わない O(n) の非重複ファイル内検索（ReDoS 安全）。
 * `caseSensitive: false` で文字長が変化する特殊 Unicode が含まれる場合も、
 * 元文字列のインデックス整合性を保つ。
 */
export function findMatches(
  text: string,
  query: string,
  options: FindOptions,
  maxMatches = DEFAULT_MAX_FIND_MATCHES,
): FindMatchesResult {
  if (query.length === 0 || text.length === 0 || maxMatches <= 0) {
    return { matches: [], truncated: false };
  }

  const matches: FindMatch[] = [];
  let truncated = false;

  if (options.caseSensitive) {
    let pos = 0;
    while (pos <= text.length - query.length) {
      const idx = text.indexOf(query, pos);
      if (idx === -1) break;
      const end = idx + query.length;
      if (!options.wholeWord || passesWholeWord(text, idx, end)) {
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
        matches.push({ start: idx, end });
        pos = end;
      } else {
        pos = idx + 1;
      }
    }
    return { matches, truncated };
  }

  const textLower = text.toLowerCase();
  const queryLower = query.toLowerCase();
  if (textLower.length === text.length && queryLower.length === query.length) {
    let pos = 0;
    while (pos <= textLower.length - queryLower.length) {
      const idx = textLower.indexOf(queryLower, pos);
      if (idx === -1) break;
      const end = idx + queryLower.length;
      if (!options.wholeWord || passesWholeWord(text, idx, end)) {
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
        matches.push({ start: idx, end });
        pos = end;
      } else {
        pos = idx + 1;
      }
    }
    return { matches, truncated };
  }

  // toLowerCase() で UTF-16 長が変わる稀な Unicode ケース用のフォールバック
  let pos = 0;
  const qLen = query.length;
  while (pos <= text.length - qLen) {
    const candidate = text.slice(pos, pos + qLen);
    if (candidate.toLowerCase() === queryLower) {
      const end = pos + qLen;
      if (!options.wholeWord || passesWholeWord(text, pos, end)) {
        if (matches.length >= maxMatches) {
          truncated = true;
          break;
        }
        matches.push({ start: pos, end });
        pos = end;
        continue;
      }
    }
    pos++;
  }
  return { matches, truncated };
}

/**
 * 現在位置から次の一致インデックスをラップアラウンド付きで返す。
 * 一致がない場合は -1 を返す。
 */
export function findNextMatch(
  matches: readonly FindMatch[],
  fromPos: number,
  inclusive = false,
): number {
  if (matches.length === 0) return -1;
  for (let i = 0; i < matches.length; i++) {
    if (inclusive ? matches[i].start >= fromPos : matches[i].start > fromPos) {
      return i;
    }
  }
  return 0;
}

/**
 * 現在位置から前の一致インデックスをラップアラウンド付きで返す。
 * 一致がない場合は -1 を返す。
 */
export function findPrevMatch(matches: readonly FindMatch[], beforePos: number): number {
  if (matches.length === 0) return -1;
  for (let i = matches.length - 1; i >= 0; i--) {
    if (matches[i].start < beforePos) {
      return i;
    }
  }
  return matches.length - 1;
}

/**
 * 指定された一致範囲を 1 件置換する。
 */
export function replaceSingle(
  text: string,
  match: FindMatch,
  replacement: string,
): ReplaceSingleResult {
  const start = Math.max(0, Math.min(text.length, match.start));
  const end = Math.max(start, Math.min(text.length, match.end));
  const nextText = text.slice(0, start) + replacement + text.slice(end);
  const nextEnd = start + replacement.length;
  return {
    text: nextText,
    selection: { start, end: nextEnd },
  };
}

/**
 * 一致箇所をすべて置換する（呼び出し側で `wouldExceedEncodedLimit` を確認すること）。
 */
export function replaceAll(
  text: string,
  query: string,
  replacement: string,
  options: FindOptions,
  maxMatches = DEFAULT_MAX_FIND_MATCHES,
): ReplaceAllResult {
  const found = findMatches(text, query, options, maxMatches);
  if (found.matches.length === 0) {
    return { text, count: 0, truncated: found.truncated };
  }
  let out = "";
  let cursor = 0;
  for (let i = 0; i < found.matches.length; i++) {
    const match = found.matches[i];
    out += text.slice(cursor, match.start) + replacement;
    cursor = match.end;
  }
  out += text.slice(cursor);
  return {
    text: out,
    count: found.matches.length,
    truncated: found.truncated,
  };
}
