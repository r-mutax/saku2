import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_RECT_COL,
  MAX_RECT_LINES,
  charIndexToDisplayCol,
  copyRect,
  deleteRect,
  displayColToCharIndex,
  extendRectSelection,
  getLineDisplayWidth,
  getRectLineSpans,
  normalizeRect,
  offsetToRectPoint,
  pasteRect,
} from "./rect-selection.ts";

describe("rect-selection display width", () => {
  it("calculates ASCII, tab stops, fullwidth CJK, and surrogate pairs", () => {
    assert.equal(getLineDisplayWidth("abc", 4), 3);
    assert.equal(getLineDisplayWidth("a\tb", 4), 5); // a(1) + tab(3) + b(1)
    assert.equal(getLineDisplayWidth("\tb", 2), 3); // tab(2) + b(1)
    assert.equal(getLineDisplayWidth("あいう", 4), 6);
    assert.equal(getLineDisplayWidth("aあ\tb", 4), 5); // a(1) + あ(2) + tab(1) + b(1)
    assert.equal(getLineDisplayWidth("😀a", 4), 3); // surrogate pair(2) + a(1)
  });

  it("converts between displayCol and charIndex with bias handling", () => {
    const line = "あaい"; // あ:[0,2), a:[2,3), い:[3,5)
    assert.equal(charIndexToDisplayCol(line, 0, 4), 0);
    assert.equal(charIndexToDisplayCol(line, 1, 4), 2);
    assert.equal(charIndexToDisplayCol(line, 2, 4), 3);
    assert.equal(charIndexToDisplayCol(line, 3, 4), 5);

    assert.equal(displayColToCharIndex(line, 0, 4, "floor"), 0);
    assert.equal(displayColToCharIndex(line, 1, 4, "floor"), 0);
    assert.equal(displayColToCharIndex(line, 1, 4, "ceil"), 1);
    assert.equal(displayColToCharIndex(line, 2, 4, "floor"), 1);
    assert.equal(displayColToCharIndex(line, 3, 4, "floor"), 2);
    assert.equal(displayColToCharIndex(line, 4, 4, "floor"), 2);
    assert.equal(displayColToCharIndex(line, 4, 4, "ceil"), 3);
    assert.equal(displayColToCharIndex(line, 99, 4, "floor"), line.length);
  });

  it("handles surrogate pairs without splitting UTF-16 halves", () => {
    const line = "😀x";
    assert.equal(displayColToCharIndex(line, 1, 4, "floor"), 0);
    assert.equal(displayColToCharIndex(line, 1, 4, "ceil"), 2);
    assert.equal(displayColToCharIndex(line, 2, 4, "floor"), 2);
    assert.equal(charIndexToDisplayCol(line, 1, 4), 0);
    assert.equal(charIndexToDisplayCol(line, 2, 4), 2);
  });

  it("converts document offsets to rect points", () => {
    const text = "abc\r\nあいう";
    assert.deepEqual(offsetToRectPoint(text, 2, 4), { line: 0, col: 2 });
    assert.deepEqual(offsetToRectPoint(text, 7, 4), { line: 1, col: 4 });
  });
});

describe("rect-selection normalize and limits", () => {
  it("normalizes reversed selections and enforces safety limits", () => {
    const norm = normalizeRect(
      { anchor: { line: 5, col: 10 }, active: { line: 2, col: 3 } },
      10,
    );
    assert.deepEqual(norm, { startLine: 2, endLine: 5, startCol: 3, endCol: 10 });

    const capped = normalizeRect(
      { anchor: { line: 0, col: 0 }, active: { line: MAX_RECT_LINES + 500, col: MAX_RECT_COL + 500 } },
      MAX_RECT_LINES + 1000,
    );
    assert.equal(capped.endLine - capped.startLine + 1, MAX_RECT_LINES);
    assert.equal(capped.endCol, MAX_RECT_COL);
  });

  it("extends rect selection within line and column bounds", () => {
    const next = extendRectSelection(
      { anchor: { line: 1, col: 2 }, active: { line: 1, col: 2 } },
      10,
      -5,
      4,
    );
    assert.deepEqual(next, {
      anchor: { line: 1, col: 2 },
      active: { line: 3, col: 0 },
    });
  });
});

describe("rect-selection copy, delete, paste, and spans", () => {
  it("copies columns including short lines as empty strings", () => {
    const text = "abcdef\n12\nあいうえ";
    const copied = copyRect(
      text,
      { anchor: { line: 0, col: 2 }, active: { line: 2, col: 4 } },
      4,
    );
    assert.equal(copied, "cd\n\nい");
    assert.equal(
      copyRect(text, { anchor: { line: 0, col: 2 }, active: { line: 2, col: 2 } }, 4),
      "",
    );
  });

  it("deletes columns while preserving CRLF line endings", () => {
    const text = "abcdef\r\n12\r\nあいうえ";
    const res = deleteRect(
      text,
      { anchor: { line: 0, col: 2 }, active: { line: 2, col: 4 } },
      4,
    );
    assert.equal(res.text, "abef\r\n12\r\nあうえ");
    assert.deepEqual(res.rect, {
      anchor: { line: 0, col: 2 },
      active: { line: 2, col: 2 },
    });
  });

  it("pastes a single clipboard line to all selected lines with space padding", () => {
    const text = "abcd\nx\nabcd";
    const res = pasteRect(
      text,
      { anchor: { line: 0, col: 3 }, active: { line: 2, col: 3 } },
      "##",
      4,
    );
    assert.equal(res.text, "abc##d\nx  ##\nabc##d");
  });

  it("pastes multiple clipboard lines sequentially across existing lines", () => {
    const text = "0000\n1\n2222";
    const res = pasteRect(
      text,
      { anchor: { line: 0, col: 2 }, active: { line: 0, col: 2 } },
      "AA\nBB\nCC\nDD",
      4,
    );
    // 実在する 3 行目まで挿入され、はみ出す 4 行目 (DD) は追加されない
    assert.equal(res.text, "00AA00\n1 BB\n22CC22");
  });

  it("round-trips empty line copy and paste without dropping trailing line", () => {
    const text = "abcd\n1\nefgh";
    const copied = copyRect(
      text,
      { anchor: { line: 0, col: 2 }, active: { line: 2, col: 4 } },
      4,
    );
    assert.equal(copied, "cd\n\ngh");
    const pasted = pasteRect(
      "ab\nx\nef",
      { anchor: { line: 0, col: 2 }, active: { line: 2, col: 2 } },
      copied,
      4,
    );
    assert.equal(pasted.text, "abcd\nx \nefgh");
  });

  it("computes overlay spans for blocks and zero-width carets", () => {
    const text = "abcd\r\n1\r\nあいう";
    const blockSpans = getRectLineSpans(
      text,
      { anchor: { line: 0, col: 2 }, active: { line: 2, col: 4 } },
      4,
    );
    assert.deepEqual(blockSpans, [
      { line: 0, start: 2, end: 4, isCaret: false },
      { line: 2, start: 10, end: 11, isCaret: false },
    ]);

    const caretSpans = getRectLineSpans(
      text,
      { anchor: { line: 0, col: 2 }, active: { line: 2, col: 2 } },
      4,
    );
    assert.deepEqual(caretSpans, [
      { line: 0, start: 2, end: 2, isCaret: true },
      { line: 2, start: 10, end: 10, isCaret: true },
    ]);
  });
});
