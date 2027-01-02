import type { SelectionRange } from "./types.ts";

export const MAX_RECT_LINES = 5_000;
export const MAX_RECT_COL = 1_024;

export interface RectPoint {
  readonly line: number;
  readonly col: number;
}

export interface RectSelection {
  readonly anchor: RectPoint;
  readonly active: RectPoint;
}

export interface NormalizedRect {
  readonly startLine: number;
  readonly endLine: number;
  readonly startCol: number;
  readonly endCol: number;
}

export interface RectLineSpan {
  readonly line: number;
  /** UTF-16 code-unit start offset in the document text. */
  readonly start: number;
  /** UTF-16 code-unit end offset in the document text. */
  readonly end: number;
  /** True when the line is zero-width at startCol (vertical caret indicator). */
  readonly isCaret: boolean;
}

export interface RectEditResult {
  readonly text: string;
  readonly rect: RectSelection;
  readonly selection: SelectionRange;
}

export interface LineSlice {
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly lineEnd: number;
  readonly eol: string;
}

export type ColBias = "floor" | "ceil" | "nearest";

/**
 * East Asian Wide / Fullwidth の簡易判定（依存ゼロ）。
 * サロゲートペア（補助平面文字）や CJK・全角記号・全角スペースを幅 2 とみなす。
 */
export function isWideCodePoint(cp: number): boolean {
  if (cp > 0xffff) return true;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303f) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6)
  ) {
    return true;
  }
  return false;
}

/**
 * 1 コードポイントの表示幅を返す。
 */
export function getCodePointDisplayWidth(
  cp: number,
  currentCol: number,
  tabWidth: number,
): number {
  const safeTab = Math.max(1, Math.trunc(tabWidth));
  if (cp === 0x09) {
    return safeTab - (currentCol % safeTab);
  }
  if (cp < 0x20 || cp === 0x7f) {
    return 0;
  }
  if (cp >= 0x20 && cp <= 0x7e) {
    return 1;
  }
  return isWideCodePoint(cp) ? 2 : 1;
}

/**
 * テキストを CRLF/LF 保持のまま行スライス配列へ分割する。
 */
export function splitLineSlices(text: string): LineSlice[] {
  const slices: LineSlice[] = [];
  let cursor = 0;
  while (true) {
    const nl = text.indexOf("\n", cursor);
    if (nl === -1) {
      slices.push({
        contentStart: cursor,
        contentEnd: text.length,
        lineEnd: text.length,
        eol: "",
      });
      break;
    }
    const hasCr = nl > cursor && text.charCodeAt(nl - 1) === 13;
    slices.push({
      contentStart: cursor,
      contentEnd: hasCr ? nl - 1 : nl,
      lineEnd: nl + 1,
      eol: hasCr ? "\r\n" : "\n",
    });
    cursor = nl + 1;
  }
  return slices;
}

/**
 * 行内の UTF-16 文字位置から表示カラム幅を計算する。
 */
export function charIndexToDisplayCol(
  line: string,
  charIndex: number,
  tabWidth: number,
): number {
  const target = Math.max(0, Math.min(line.length, charIndex));
  let col = 0;
  let i = 0;
  while (i < target) {
    const cp = line.codePointAt(i);
    if (cp === undefined) break;
    const step = cp > 0xffff ? 2 : 1;
    if (i + step > target) break;
    col += getCodePointDisplayWidth(cp, col, tabWidth);
    i += step;
  }
  return col;
}

/**
 * 行全体の表示カラム幅を計算する。
 */
export function getLineDisplayWidth(line: string, tabWidth: number): number {
  return charIndexToDisplayCol(line, line.length, tabWidth);
}

/**
 * 表示カラム幅から行内の UTF-16 文字位置へ変換する。
 */
export function displayColToCharIndex(
  line: string,
  targetCol: number,
  tabWidth: number,
  bias: ColBias = "floor",
): number {
  const safeTarget = Math.max(0, targetCol);
  if (safeTarget === 0 || line.length === 0) return 0;

  let col = 0;
  let i = 0;
  while (i < line.length) {
    const cp = line.codePointAt(i);
    if (cp === undefined) break;
    const step = cp > 0xffff ? 2 : 1;
    const width = getCodePointDisplayWidth(cp, col, tabWidth);
    const nextCol = col + width;

    if (nextCol === safeTarget) {
      return i + step;
    }
    if (nextCol > safeTarget) {
      if (bias === "ceil") return i + step;
      if (bias === "nearest") {
        return safeTarget - col >= nextCol - safeTarget ? i + step : i;
      }
      return i;
    }
    col = nextCol;
    i += step;
  }
  return line.length;
}

/**
 * テキスト全体の UTF-16 オフセットを (line, displayCol) へ変換する。
 */
export function offsetToRectPoint(
  text: string,
  offset: number,
  tabWidth: number,
): RectPoint {
  const clamped = Math.max(0, Math.min(text.length, offset));
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  let lineContentEnd = clamped;
  if (lineContentEnd > lineStart && text.charCodeAt(lineContentEnd - 1) === 13) {
    lineContentEnd--;
  }
  const lineText = text.slice(lineStart, lineContentEnd);
  return {
    line,
    col: Math.min(MAX_RECT_COL, getLineDisplayWidth(lineText, tabWidth)),
  };
}

/**
 * (line, displayCol) をテキスト全体の UTF-16 オフセットへ変換する。
 */
export function rectPointToOffset(
  text: string,
  point: RectPoint,
  tabWidth: number,
  bias: ColBias = "nearest",
): number {
  const slices = splitLineSlices(text);
  const lineIdx = Math.max(0, Math.min(slices.length - 1, Math.trunc(point.line)));
  const slice = slices[lineIdx];
  const lineText = text.slice(slice.contentStart, slice.contentEnd);
  const charIdx = displayColToCharIndex(lineText, Math.max(0, point.col), tabWidth, bias);
  return slice.contentStart + charIdx;
}

/**
 * 矩形選択を安全上限・テキスト行数内へ正規化する。
 */
export function normalizeRect(
  rect: RectSelection,
  lineCount?: number,
): NormalizedRect {
  const maxLine =
    lineCount !== undefined ? Math.max(0, Math.trunc(lineCount) - 1) : Number.MAX_SAFE_INTEGER;
  const aLine = Math.max(0, Math.min(maxLine, Math.trunc(rect.anchor.line)));
  const bLine = Math.max(0, Math.min(maxLine, Math.trunc(rect.active.line)));
  const startLine = Math.min(aLine, bLine);
  let endLine = Math.max(aLine, bLine);
  if (endLine - startLine + 1 > MAX_RECT_LINES) {
    endLine = startLine + MAX_RECT_LINES - 1;
  }

  const aCol = Math.max(0, Math.min(MAX_RECT_COL, Math.trunc(rect.anchor.col)));
  const bCol = Math.max(0, Math.min(MAX_RECT_COL, Math.trunc(rect.active.col)));
  return {
    startLine,
    endLine,
    startCol: Math.min(aCol, bCol),
    endCol: Math.max(aCol, bCol),
  };
}

/**
 * 矩形選択の active 位置をデルタ移動して新しい RectSelection を返す。
 */
export function extendRectSelection(
  rect: RectSelection,
  deltaLine: number,
  deltaCol: number,
  lineCount: number,
): RectSelection {
  const maxLine = Math.max(0, lineCount - 1);
  let nextLine = Math.max(0, Math.min(maxLine, Math.trunc(rect.active.line) + deltaLine));
  const anchorLine = Math.max(0, Math.min(maxLine, Math.trunc(rect.anchor.line)));
  if (Math.abs(nextLine - anchorLine) + 1 > MAX_RECT_LINES) {
    nextLine =
      nextLine > anchorLine
        ? anchorLine + MAX_RECT_LINES - 1
        : anchorLine - MAX_RECT_LINES + 1;
  }
  const nextCol = Math.max(0, Math.min(MAX_RECT_COL, Math.trunc(rect.active.col) + deltaCol));
  return {
    anchor: { line: anchorLine, col: Math.max(0, Math.min(MAX_RECT_COL, Math.trunc(rect.anchor.col))) },
    active: { line: nextLine, col: nextCol },
  };
}

/**
 * オーバーレイ描画用に行ごとの絶対 UTF-16 スパン一覧を返す。
 */
export function getRectLineSpans(
  text: string,
  rect: RectSelection,
  tabWidth: number,
): RectLineSpan[] {
  const slices = splitLineSlices(text);
  const norm = normalizeRect(rect, slices.length);
  const spans: RectLineSpan[] = [];

  for (let line = norm.startLine; line <= norm.endLine; line++) {
    const slice = slices[line];
    const lineText = text.slice(slice.contentStart, slice.contentEnd);
    const width = getLineDisplayWidth(lineText, tabWidth);

    if (norm.startCol === norm.endCol) {
      if (width >= norm.startCol) {
        const idx = displayColToCharIndex(lineText, norm.startCol, tabWidth, "nearest");
        const offset = slice.contentStart + idx;
        spans.push({ line, start: offset, end: offset, isCaret: true });
      }
      continue;
    }

    if (width <= norm.startCol) {
      continue;
    }
    const startIdx = displayColToCharIndex(lineText, norm.startCol, tabWidth, "floor");
    const endIdx = displayColToCharIndex(lineText, norm.endCol, tabWidth, "ceil");
    if (endIdx > startIdx) {
      spans.push({
        line,
        start: slice.contentStart + startIdx,
        end: slice.contentStart + endIdx,
        isCaret: false,
      });
    }
  }

  return spans;
}

/**
 * 矩形選択範囲の各行を切り取り改行（\n）で連結して返す。
 * 短い行は空文字として含める。幅 0 の場合は空文字を返す。
 */
export function copyRect(
  text: string,
  rect: RectSelection,
  tabWidth: number,
): string {
  const slices = splitLineSlices(text);
  const norm = normalizeRect(rect, slices.length);
  if (norm.startCol === norm.endCol) return "";

  const out: string[] = [];
  for (let line = norm.startLine; line <= norm.endLine; line++) {
    const slice = slices[line];
    const lineText = text.slice(slice.contentStart, slice.contentEnd);
    const width = getLineDisplayWidth(lineText, tabWidth);
    if (width <= norm.startCol) {
      out.push("");
      continue;
    }
    const startIdx = displayColToCharIndex(lineText, norm.startCol, tabWidth, "floor");
    const endIdx = displayColToCharIndex(lineText, norm.endCol, tabWidth, "ceil");
    out.push(lineText.slice(startIdx, endIdx));
  }
  return out.join("\n");
}

/**
 * 矩形選択範囲の各行の対象列を削除する。
 */
export function deleteRect(
  text: string,
  rect: RectSelection,
  tabWidth: number,
): RectEditResult {
  const slices = splitLineSlices(text);
  const norm = normalizeRect(rect, slices.length);
  const nextRect: RectSelection = {
    anchor: { line: norm.startLine, col: norm.startCol },
    active: { line: norm.endLine, col: norm.startCol },
  };
  if (norm.startCol === norm.endCol) {
    const caret = rectPointToOffset(text, nextRect.anchor, tabWidth, "nearest");
    return { text, rect: nextRect, selection: { start: caret, end: caret } };
  }

  const parts: string[] = [];
  if (norm.startLine > 0) {
    parts.push(text.slice(0, slices[norm.startLine].contentStart));
  }
  let changed = false;
  for (let line = norm.startLine; line <= norm.endLine; line++) {
    const slice = slices[line];
    const lineText = text.slice(slice.contentStart, slice.contentEnd);
    const width = getLineDisplayWidth(lineText, tabWidth);
    if (width <= norm.startCol) {
      parts.push(lineText, slice.eol);
      continue;
    }
    const startIdx = displayColToCharIndex(lineText, norm.startCol, tabWidth, "floor");
    const endIdx = displayColToCharIndex(lineText, norm.endCol, tabWidth, "ceil");
    if (endIdx > startIdx) {
      changed = true;
      parts.push(lineText.slice(0, startIdx), lineText.slice(endIdx), slice.eol);
    } else {
      parts.push(lineText, slice.eol);
    }
  }
  if (norm.endLine + 1 < slices.length) {
    parts.push(text.slice(slices[norm.endLine + 1].contentStart));
  }

  const nextText = changed ? parts.join("") : text;
  const caret = rectPointToOffset(nextText, nextRect.anchor, tabWidth, "nearest");
  return {
    text: nextText,
    rect: nextRect,
    selection: { start: caret, end: caret },
  };
}

/**
 * 矩形貼り付けを実行する。
 * - クリップボード 1 行: 選択中の全行の startCol へ同じ文字列を挿入
 * - クリップボード複数行: startLine から実在する各行の startCol へ順挿入
 * - 行幅が startCol 未満の場合は半角スペースで startCol までパディングする
 */
export function pasteRect(
  text: string,
  rect: RectSelection,
  clipboardText: string,
  tabWidth: number,
): RectEditResult {
  const slices = splitLineSlices(text);
  const norm = normalizeRect(rect, slices.length);
  const clipLines = clipboardText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");

  const isSingleLine = clipLines.length === 1;
  const targetEndLine = isSingleLine
    ? norm.endLine
    : Math.min(slices.length - 1, norm.startLine + Math.min(clipLines.length, MAX_RECT_LINES) - 1);

  const parts: string[] = [];
  if (norm.startLine > 0) {
    parts.push(text.slice(0, slices[norm.startLine].contentStart));
  }

  for (let line = norm.startLine; line <= targetEndLine; line++) {
    const slice = slices[line];
    const lineText = text.slice(slice.contentStart, slice.contentEnd);
    const insertText = isSingleLine ? clipLines[0] : clipLines[line - norm.startLine];
    const width = getLineDisplayWidth(lineText, tabWidth);

    if (width < norm.startCol) {
      const padding = " ".repeat(norm.startCol - width);
      parts.push(lineText, padding, insertText, slice.eol);
    } else {
      const insertIdx = displayColToCharIndex(lineText, norm.startCol, tabWidth, "floor");
      parts.push(lineText.slice(0, insertIdx), insertText, lineText.slice(insertIdx), slice.eol);
    }
  }

  if (targetEndLine + 1 < slices.length) {
    parts.push(text.slice(slices[targetEndLine + 1].contentStart));
  }

  const nextText = parts.join("");
  const nextRect: RectSelection = {
    anchor: { line: norm.startLine, col: norm.startCol },
    active: { line: targetEndLine, col: norm.startCol },
  };
  const caret = rectPointToOffset(nextText, nextRect.anchor, tabWidth, "nearest");
  return {
    text: nextText,
    rect: nextRect,
    selection: { start: caret, end: caret },
  };
}
