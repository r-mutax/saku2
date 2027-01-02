import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyAutoIndentEnter, applyIndent, applyOutdent } from "./editor-indent.ts";

describe("editor-indent", () => {
  it("inserts literal tab or soft spaces at cursor", () => {
    assert.deepEqual(applyIndent("abc", { start: 1, end: 1 }, 2, false), {
      text: "a\tbc",
      selection: { start: 2, end: 2 },
    });
    assert.deepEqual(applyIndent("abc", { start: 1, end: 1 }, 4, true), {
      text: "a    bc",
      selection: { start: 5, end: 5 },
    });
  });

  it("replaces single-line selection when indenting", () => {
    assert.deepEqual(applyIndent("hello world", { start: 6, end: 11 }, 2, true), {
      text: "hello   ",
      selection: { start: 8, end: 8 },
    });
  });

  it("indents and outdents multi-line selections cleanly", () => {
    const src = "line1\nline2\nline3";
    const indented = applyIndent(src, { start: 2, end: 10 }, 2, true);
    assert.equal(indented.text, "  line1\n  line2\nline3");
    assert.deepEqual(indented.selection, { start: 4, end: 14 });

    const outdented = applyOutdent(indented.text, indented.selection, 2);
    assert.equal(outdented.text, src);
    assert.deepEqual(outdented.selection, { start: 2, end: 10 });
  });

  it("excludes trailing empty line when selection ends right after newline", () => {
    const src = "a\nb\nc";
    const res = applyIndent(src, { start: 0, end: 2 }, 4, false);
    assert.equal(res.text, "\ta\nb\nc");
    assert.deepEqual(res.selection, { start: 1, end: 3 });
  });

  it("outdents a single leading tab or up to tabWidth spaces", () => {
    assert.deepEqual(applyOutdent("\thello", { start: 3, end: 3 }, 4), {
      text: "hello",
      selection: { start: 2, end: 2 },
    });
    assert.deepEqual(applyOutdent("   hello", { start: 3, end: 3 }, 2), {
      text: " hello",
      selection: { start: 1, end: 1 },
    });
    assert.deepEqual(applyOutdent("hello", { start: 2, end: 2 }, 4), {
      text: "hello",
      selection: { start: 2, end: 2 },
    });
  });

  it("auto-indents on Enter inheriting leading whitespace and adding level after '{'", () => {
    assert.deepEqual(applyAutoIndentEnter("  foo", { start: 5, end: 5 }, 2, true), {
      text: "  foo\n  ",
      selection: { start: 8, end: 8 },
    });
    assert.deepEqual(applyAutoIndentEnter("  if (x) { ", { start: 11, end: 11 }, 2, true), {
      text: "  if (x) { \n    ",
      selection: { start: 16, end: 16 },
    });
    assert.deepEqual(applyAutoIndentEnter("\tfn main() {", { start: 12, end: 12 }, 4, false), {
      text: "\tfn main() {\n\t\t",
      selection: { start: 15, end: 15 },
    });
    // カーソルが先頭空白の途中にある場合はカーソル位置までの空白だけ継承する
    assert.deepEqual(applyAutoIndentEnter("    foo", { start: 2, end: 2 }, 2, true), {
      text: "  \n    foo",
      selection: { start: 5, end: 5 },
    });
  });
});
