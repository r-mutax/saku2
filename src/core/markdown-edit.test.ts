import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toggleMarkdownWrap } from "./markdown-edit.ts";

describe("markdown-edit", () => {
  it("wraps and unwraps selected text with bold marker", () => {
    const wrapped = toggleMarkdownWrap("hello world", 6, 11, "**");
    assert.deepEqual(wrapped, {
      text: "hello **world**",
      selectionStart: 8,
      selectionEnd: 13,
    });
    const unwrappedOuter = toggleMarkdownWrap(wrapped.text, 8, 13, "**");
    assert.deepEqual(unwrappedOuter, {
      text: "hello world",
      selectionStart: 6,
      selectionEnd: 11,
    });
    const unwrappedInner = toggleMarkdownWrap("hello **world**", 6, 15, "**");
    assert.deepEqual(unwrappedInner, {
      text: "hello world",
      selectionStart: 6,
      selectionEnd: 11,
    });
  });

  it("inserts empty marker pair at cursor and keeps bold intact when toggling italic", () => {
    assert.deepEqual(toggleMarkdownWrap("ab", 1, 1, "*"), {
      text: "a**b",
      selectionStart: 2,
      selectionEnd: 2,
    });
    // `**word**` の外側に対して italic (`*`) を押した場合は bold を壊さず内側を包む
    const nested = toggleMarkdownWrap("**word**", 2, 6, "*");
    assert.deepEqual(nested, {
      text: "***word***",
      selectionStart: 3,
      selectionEnd: 7,
    });
    // `***word***` の内側選択で italic (`*`) を押した場合は `**word**` に解除される
    assert.deepEqual(toggleMarkdownWrap("***word***", 3, 7, "*"), {
      text: "**word**",
      selectionStart: 2,
      selectionEnd: 6,
    });
    // `**a**` 全体選択で italic (`*`) を押しても太字を剥がさない
    assert.deepEqual(toggleMarkdownWrap("**a**", 0, 5, "*"), {
      text: "***a***",
      selectionStart: 1,
      selectionEnd: 6,
    });
  });
});
