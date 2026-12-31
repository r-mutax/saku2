import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TerminalCommandHistory } from "./terminal-history.ts";

describe("TerminalCommandHistory", () => {
  it("skips empty and consecutive duplicates and enforces maxItems", () => {
    const h = new TerminalCommandHistory(3);
    h.push("   ");
    h.push("dir");
    h.push("dir");
    h.push("git status");
    h.push("cargo test");
    h.push("npm test");
    assert.equal(h.getSize(), 3);
    assert.equal(h.prev("draft"), "npm test");
    assert.equal(h.prev("draft"), "cargo test");
    assert.equal(h.prev("draft"), "git status");
    assert.equal(h.prev("draft"), "git status");
    assert.equal(h.next(), "cargo test");
    assert.equal(h.next(), "npm test");
    assert.equal(h.next(), "draft");
    assert.equal(h.next(), null);
  });

  it("resets cursor on push, manual reset, and clear", () => {
    const h = new TerminalCommandHistory();
    h.push("a");
    h.push("b");
    assert.equal(h.prev(""), "b");
    h.resetCursor();
    assert.equal(h.prev("x"), "b");
    h.push("c");
    assert.equal(h.next(), null);
    h.clear();
    assert.equal(h.getSize(), 0);
    assert.equal(h.prev(""), null);
  });
});
