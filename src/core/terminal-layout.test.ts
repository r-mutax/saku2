import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampStoredTerminalHeight,
  clampTerminalHeight,
  computePtySize,
  DEFAULT_TERMINAL_HEIGHT,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
  PTY_MAX_COLS,
  PTY_MAX_ROWS,
  PTY_MIN_COLS,
  PTY_MIN_ROWS,
} from "./terminal-layout.ts";

describe("terminal-layout", () => {
  it("clamps stored height and falls back to default for invalid input", () => {
    assert.equal(clampStoredTerminalHeight(null), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight(""), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight("   "), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight("abc"), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight(Number.NaN), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight(Number.POSITIVE_INFINITY), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight(40), MIN_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight(999), MAX_TERMINAL_HEIGHT);
    assert.equal(clampStoredTerminalHeight("240.4"), 240);
  });

  it("applies viewport 60% dynamic cap while never dropping below minimum", () => {
    // 420 * 0.6 = 252
    assert.equal(clampTerminalHeight(400, 420), 252);
    // 100 * 0.6 = 60 -> floor clamped to MIN_TERMINAL_HEIGHT (120)
    assert.equal(clampTerminalHeight(300, 100), MIN_TERMINAL_HEIGHT);
    // 1000 * 0.6 = 600 -> capped by MAX_TERMINAL_HEIGHT (480)
    assert.equal(clampTerminalHeight(600, 1000), MAX_TERMINAL_HEIGHT);
  });

  it("clamps computed PTY size within Rust backend bounds", () => {
    assert.deepEqual(computePtySize(0, 0), { cols: PTY_MIN_COLS, rows: PTY_MIN_ROWS });
    assert.deepEqual(computePtySize(10_000, 10_000), { cols: PTY_MAX_COLS, rows: PTY_MAX_ROWS });
    const mid = computePtySize(900, 240);
    assert.ok(mid.cols >= PTY_MIN_COLS && mid.cols <= PTY_MAX_COLS);
    assert.ok(mid.rows >= PTY_MIN_ROWS && mid.rows <= PTY_MAX_ROWS);
  });
});
