import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findMatches,
  findNextMatch,
  findPrevMatch,
  replaceAll,
  replaceSingle,
} from "./find-replace.ts";

describe("find-replace", () => {
  it("returns empty results for empty query or empty text", () => {
    assert.deepEqual(findMatches("hello", "", { caseSensitive: false, wholeWord: false }), {
      matches: [],
      truncated: false,
    });
    assert.deepEqual(findMatches("", "hello", { caseSensitive: false, wholeWord: false }), {
      matches: [],
      truncated: false,
    });
  });

  it("supports case-sensitive and case-insensitive matching including Japanese", () => {
    const text = "Foo foo FOO 日本語 と 日本語";
    assert.deepEqual(
      findMatches(text, "foo", { caseSensitive: true, wholeWord: false }).matches,
      [{ start: 4, end: 7 }],
    );
    assert.deepEqual(
      findMatches(text, "foo", { caseSensitive: false, wholeWord: false }).matches,
      [
        { start: 0, end: 3 },
        { start: 4, end: 7 },
        { start: 8, end: 11 },
      ],
    );
    assert.equal(
      findMatches(text, "日本語", { caseSensitive: false, wholeWord: false }).matches.length,
      2,
    );
  });

  it("enforces whole-word ASCII boundaries and avoids overlapping matches", () => {
    const text = "cat scatter cat_1 (cat) aaaa";
    assert.deepEqual(
      findMatches(text, "cat", { caseSensitive: false, wholeWord: true }).matches,
      [
        { start: 0, end: 3 },
        { start: 19, end: 22 },
      ],
    );
    assert.deepEqual(
      findMatches("aaaa", "aa", { caseSensitive: true, wholeWord: false }).matches,
      [
        { start: 0, end: 2 },
        { start: 2, end: 4 },
      ],
    );
  });

  it("wraps around cleanly for next/prev navigation", () => {
    const matches = [
      { start: 0, end: 2 },
      { start: 10, end: 12 },
      { start: 20, end: 22 },
    ];
    assert.equal(findNextMatch(matches, 0, false), 1);
    assert.equal(findNextMatch(matches, 0, true), 0);
    assert.equal(findNextMatch(matches, 25, false), 0);
    assert.equal(findPrevMatch(matches, 0), 2);
    assert.equal(findPrevMatch(matches, 15), 1);
    assert.equal(findNextMatch([], 0), -1);
    assert.equal(findPrevMatch([], 0), -1);
  });

  it("enforces maxMatches truncation flag", () => {
    const text = "a ".repeat(20);
    const res = findMatches(text, "a", { caseSensitive: true, wholeWord: false }, 5);
    assert.equal(res.matches.length, 5);
    assert.equal(res.truncated, true);
  });

  it("replaces single match and all matches accurately", () => {
    const single = replaceSingle("foo bar foo", { start: 4, end: 7 }, "baz!");
    assert.deepEqual(single, {
      text: "foo baz! foo",
      selection: { start: 4, end: 8 },
    });

    const all = replaceAll("foo Foo FOO", "foo", "x", {
      caseSensitive: false,
      wholeWord: false,
    });
    assert.deepEqual(all, {
      text: "x x x",
      count: 3,
      truncated: false,
    });

    const none = replaceAll("abc", "zzz", "x", {
      caseSensitive: false,
      wholeWord: false,
    });
    assert.deepEqual(none, {
      text: "abc",
      count: 0,
      truncated: false,
    });
  });

  it("keeps indices aligned when lowercasing special Unicode characters", () => {
    const text = "İ foo FOO";
    const res = findMatches(text, "foo", { caseSensitive: false, wholeWord: false });
    assert.deepEqual(
      res.matches.map((m) => text.slice(m.start, m.end)),
      ["foo", "FOO"],
    );
  });
});
