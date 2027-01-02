import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deleteLines,
  duplicateLines,
  getLineStartOffset,
  moveLines,
  trimTrailingWhitespace,
} from "./editor-lines.ts";

describe("editor-lines", () => {
  it("moves single and multi-line selections up and down safely", () => {
    const src = "a\nb\nc\nd";
    const up = moveLines(src, { start: 2, end: 5 }, "up");
    assert.equal(up.text, "b\nc\na\nd");
    assert.deepEqual(up.selection, { start: 0, end: 3 });

    const upTop = moveLines(up.text, up.selection, "up");
    assert.equal(upTop.text, up.text);

    const down = moveLines(src, { start: 2, end: 3 }, "down");
    assert.equal(down.text, "a\nc\nb\nd");
    assert.deepEqual(down.selection, { start: 4, end: 5 });

    const downBottom = moveLines(src, { start: 6, end: 7 }, "down");
    assert.equal(downBottom.text, src);
  });

  it("duplicates single and multi-line blocks downward", () => {
    assert.deepEqual(duplicateLines("a\nb\nc", { start: 2, end: 3 }), {
      text: "a\nb\nb\nc",
      selection: { start: 4, end: 5 },
    });
    assert.deepEqual(duplicateLines("a\nb\nc", { start: 0, end: 4 }), {
      text: "a\nb\na\nb\nc",
      selection: { start: 4, end: 8 },
    });
  });

  it("deletes lines at start, middle, end, and single-line docs", () => {
    assert.deepEqual(deleteLines("a\nb\nc", { start: 2, end: 2 }), {
      text: "a\nc",
      selection: { start: 2, end: 2 },
    });
    assert.deepEqual(deleteLines("a\nb\nc", { start: 4, end: 5 }), {
      text: "a\nb",
      selection: { start: 3, end: 3 },
    });
    assert.deepEqual(deleteLines("only", { start: 2, end: 2 }), {
      text: "",
      selection: { start: 0, end: 0 },
    });
    assert.deepEqual(deleteLines("", { start: 0, end: 0 }), {
      text: "",
      selection: { start: 0, end: 0 },
    });
  });

  it("trims trailing spaces and tabs while preserving CRLF and LF", () => {
    assert.deepEqual(trimTrailingWhitespace("a  \tb\r\nc \t\nd"), {
      text: "a  \tb\r\nc\nd",
      changed: true,
    });
    assert.deepEqual(trimTrailingWhitespace("a  \r\nb\t \n"), {
      text: "a\r\nb\n",
      changed: true,
    });
    assert.deepEqual(trimTrailingWhitespace("clean\r\nline"), {
      text: "clean\r\nline",
      changed: false,
    });
  });

  it("computes clamped 1-based line start offsets", () => {
    const src = "first\nsecond\nthird";
    assert.equal(getLineStartOffset(src, 0), 0);
    assert.equal(getLineStartOffset(src, 1), 0);
    assert.equal(getLineStartOffset(src, 2), 6);
    assert.equal(getLineStartOffset(src, 3), 13);
    assert.equal(getLineStartOffset(src, 999), 13);
    assert.equal(getLineStartOffset("", 5), 0);
  });
});
