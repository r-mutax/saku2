import type { SelectionRange } from "./types.ts";

export interface LineEditResult {
  readonly text: string;
  readonly selection: SelectionRange;
}

export interface TrimResult {
  readonly text: string;
  readonly changed: boolean;
}

function clampSelection(text: string, selection: SelectionRange): SelectionRange {
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end));
  return { start, end };
}

function findLineStart(text: string, pos: number): number {
  let i = Math.max(0, Math.min(text.length, pos));
  while (i > 0 && text.charCodeAt(i - 1) !== 10) {
    i--;
  }
  return i;
}

function findLineEnd(text: string, pos: number): number {
  let i = Math.max(0, Math.min(text.length, pos));
  while (i < text.length && text.charCodeAt(i) !== 10) {
    i++;
  }
  return i;
}

function getSelectedLineBlock(
  text: string,
  selection: SelectionRange,
): { readonly blockStart: number; readonly blockEnd: number; readonly start: number; readonly end: number } {
  const clamped = clampSelection(text, selection);
  const blockStart = findLineStart(text, clamped.start);
  const effectiveEnd =
    clamped.end > clamped.start && text.charCodeAt(clamped.end - 1) === 10
      ? clamped.end - 1
      : clamped.end;
  const blockEnd = findLineEnd(text, effectiveEnd);
  return { blockStart, blockEnd, start: clamped.start, end: clamped.end };
}

/**
 * 選択中の行（またはカーソル行）を 1 行上または下へ移動する。
 */
export function moveLines(
  text: string,
  selection: SelectionRange,
  direction: "up" | "down",
): LineEditResult {
  const { blockStart, blockEnd, start, end } = getSelectedLineBlock(text, selection);
  const block = text.slice(blockStart, blockEnd);

  if (direction === "up") {
    if (blockStart === 0) {
      return { text, selection: { start, end } };
    }
    const prevEnd = blockStart - 1; // '\n'
    const prevStart = findLineStart(text, prevEnd);
    const prevLine = text.slice(prevStart, prevEnd);
    const nextText =
      text.slice(0, prevStart) + block + "\n" + prevLine + text.slice(blockEnd);
    const shift = prevLine.length + 1;
    return {
      text: nextText,
      selection: { start: start - shift, end: end - shift },
    };
  }

  if (blockEnd >= text.length) {
    return { text, selection: { start, end } };
  }
  const nextStart = blockEnd + 1;
  const nextEnd = findLineEnd(text, nextStart);
  const nextLine = text.slice(nextStart, nextEnd);
  const nextText =
    text.slice(0, blockStart) + nextLine + "\n" + block + text.slice(nextEnd);
  const shift = nextLine.length + 1;
  return {
    text: nextText,
    selection: { start: start + shift, end: end + shift },
  };
}

/**
 * 選択中の行（またはカーソル行）を直下へ複製する。
 */
export function duplicateLines(
  text: string,
  selection: SelectionRange,
  direction: "down" = "down",
): LineEditResult {
  void direction;
  const { blockStart, blockEnd, start, end } = getSelectedLineBlock(text, selection);
  const block = text.slice(blockStart, blockEnd);
  const insertion = "\n" + block;
  const nextText = text.slice(0, blockEnd) + insertion + text.slice(blockEnd);
  const shift = insertion.length;
  return {
    text: nextText,
    selection: { start: start + shift, end: end + shift },
  };
}

/**
 * 選択中の行（またはカーソル行）を削除する。
 */
export function deleteLines(text: string, selection: SelectionRange): LineEditResult {
  if (text.length === 0) {
    return { text, selection: { start: 0, end: 0 } };
  }
  const { blockStart, blockEnd } = getSelectedLineBlock(text, selection);
  if (blockEnd < text.length) {
    // 行末の '\n' も合わせて削除
    const nextText = text.slice(0, blockStart) + text.slice(blockEnd + 1);
    return { text: nextText, selection: { start: blockStart, end: blockStart } };
  }
  if (blockStart > 0) {
    // 最終行の場合は直前の '\n' を含めて削除
    const nextStart = blockStart - 1;
    const nextText = text.slice(0, nextStart);
    return { text: nextText, selection: { start: nextStart, end: nextStart } };
  }
  return { text: "", selection: { start: 0, end: 0 } };
}

/**
 * 各行末の半角スペース / タブのみを除去する（LF / CRLF 改行をそのまま保持する）。
 */
export function trimTrailingWhitespace(text: string): TrimResult {
  if (text.length === 0) return { text, changed: false };
  let out = "";
  let changed = false;
  let cursor = 0;

  while (cursor <= text.length) {
    const nl = text.indexOf("\n", cursor);
    const rawEnd = nl === -1 ? text.length : nl;
    const hasCr = rawEnd > cursor && text.charCodeAt(rawEnd - 1) === 13;
    const contentEnd = hasCr ? rawEnd - 1 : rawEnd;

    let trimEnd = contentEnd;
    while (trimEnd > cursor) {
      const ch = text.charCodeAt(trimEnd - 1);
      if (ch !== 32 && ch !== 9) break;
      trimEnd--;
    }
    if (trimEnd !== contentEnd) {
      changed = true;
    }
    out += text.slice(cursor, trimEnd);
    if (hasCr) out += "\r";
    if (nl === -1) break;
    out += "\n";
    cursor = nl + 1;
  }

  return changed ? { text: out, changed: true } : { text, changed: false };
}

/**
 * 1 始まりの行番号をテキスト先頭からの文字オフセットへ変換する（範囲外は 1..lineCount にクランプ）。
 */
export function getLineStartOffset(text: string, lineNumber1Based: number): number {
  const target = Number.isFinite(lineNumber1Based) ? Math.max(1, Math.trunc(lineNumber1Based)) : 1;
  if (target === 1 || text.length === 0) return 0;

  let line = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      if (line === target) {
        return i + 1;
      }
    }
  }
  // 最終行を超えた場合は最終行の先頭へクランプ
  return findLineStart(text, text.length);
}
