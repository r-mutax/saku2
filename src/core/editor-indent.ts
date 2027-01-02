import type { SelectionRange } from "./types.ts";

export type TabWidth = 2 | 4;

export interface IndentResult {
  readonly text: string;
  readonly selection: SelectionRange;
}

export function makeIndentUnit(tabWidth: TabWidth, insertSpaces: boolean): string {
  return insertSpaces ? " ".repeat(tabWidth) : "\t";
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

function computeOutdentPrefixLength(text: string, lineStart: number, tabWidth: TabWidth): number {
  if (lineStart >= text.length) return 0;
  if (text.charCodeAt(lineStart) === 9) {
    return 1; // '\t'
  }
  let spaces = 0;
  while (
    spaces < tabWidth &&
    lineStart + spaces < text.length &&
    text.charCodeAt(lineStart + spaces) === 32
  ) {
    spaces++;
  }
  return spaces;
}

/**
 * Tab キー入力のインデント処理を純粋関数で計算する。
 * - 単一カーソル: カーソル位置へタブ/スペースを挿入
 * - 複数行選択: 選択範囲に触れる全行の先頭へインデントを挿入
 * - 同一行内の選択: 単一カーソル同様に選択範囲を単位で置換
 */
export function applyIndent(
  text: string,
  selection: SelectionRange,
  tabWidth: TabWidth,
  insertSpaces: boolean,
): IndentResult {
  const unit = makeIndentUnit(tabWidth, insertSpaces);
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end));
  const selected = text.slice(start, end);

  if (!selected.includes("\n")) {
    const nextText = text.slice(0, start) + unit + text.slice(end);
    const nextPos = start + unit.length;
    return { text: nextText, selection: { start: nextPos, end: nextPos } };
  }

  const blockStart = findLineStart(text, start);
  // 選択末尾がちょうど行頭にある場合、その空の次行はインデント対象外にする
  const effectiveEnd = end > start && text.charCodeAt(end - 1) === 10 ? end - 1 : end;
  const blockEnd = findLineEnd(text, effectiveEnd);
  const block = text.slice(blockStart, blockEnd);
  const lines = block.split("\n");
  const indented = lines.map((line) => unit + line).join("\n");

  const nextText = text.slice(0, blockStart) + indented + text.slice(blockEnd);
  const nextStart = start + unit.length;
  const nextEnd = end + unit.length * lines.length;
  return { text: nextText, selection: { start: nextStart, end: nextEnd } };
}

/**
 * Shift+Tab キー入力のアンインデント処理を純粋関数で計算する。
 * 行頭のタブ 1 文字または最大 tabWidth 個の半角スペースを除去する。
 */
export function applyOutdent(
  text: string,
  selection: SelectionRange,
  tabWidth: TabWidth,
): IndentResult {
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end));
  const blockStart = findLineStart(text, start);
  const effectiveEnd = end > start && text.charCodeAt(end - 1) === 10 ? end - 1 : end;
  const blockEnd = findLineEnd(text, effectiveEnd);

  let out = text.slice(0, blockStart);
  let cursor = blockStart;
  let totalRemoved = 0;
  let removedBeforeStart = 0;
  let lineIndex = 0;

  while (cursor <= blockEnd) {
    const nl = text.indexOf("\n", cursor);
    const lineEnd = nl === -1 || nl > blockEnd ? blockEnd : nl;
    const removed = computeOutdentPrefixLength(text, cursor, tabWidth);
    if (lineIndex === 0) {
      removedBeforeStart = Math.min(removed, Math.max(0, start - cursor));
    }
    totalRemoved += removed;
    out += text.slice(cursor + removed, lineEnd);
    if (nl === -1 || nl >= blockEnd) break;
    out += "\n";
    cursor = nl + 1;
    lineIndex++;
  }

  out += text.slice(blockEnd);
  if (totalRemoved === 0) {
    return { text, selection: { start, end } };
  }

  const nextStart = Math.max(blockStart, start - removedBeforeStart);
  const nextEnd = Math.max(nextStart, end - totalRemoved);
  return { text: out, selection: { start: nextStart, end: nextEnd } };
}

/**
 * Enter 押下時の自動インデントを純粋関数で計算する。
 * 前行先頭の半角スペース/タブを継承し、カーソル直前（末尾空白を除く）が `{` の場合は 1 段追加する。
 */
export function applyAutoIndentEnter(
  text: string,
  selection: SelectionRange,
  tabWidth: TabWidth,
  insertSpaces: boolean,
): IndentResult {
  const start = Math.max(0, Math.min(text.length, selection.start));
  const end = Math.max(start, Math.min(text.length, selection.end));
  const lineStart = findLineStart(text, start);

  let indentEnd = lineStart;
  while (indentEnd < start) {
    const ch = text.charCodeAt(indentEnd);
    if (ch !== 32 && ch !== 9) break;
    indentEnd++;
  }
  let indent = text.slice(lineStart, indentEnd);

  // カーソル直前の非空白文字が '{' なら 1 段深くする
  let prev = start - 1;
  while (prev >= lineStart) {
    const ch = text.charCodeAt(prev);
    if (ch !== 32 && ch !== 9) break;
    prev--;
  }
  if (prev >= lineStart && text.charCodeAt(prev) === 123) {
    indent += makeIndentUnit(tabWidth, insertSpaces);
  }

  const inserted = "\n" + indent;
  const nextText = text.slice(0, start) + inserted + text.slice(end);
  const nextPos = start + inserted.length;
  return { text: nextText, selection: { start: nextPos, end: nextPos } };
}
