import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_TERMINAL_HEIGHT,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
} from "../core/terminal-layout.ts";
import {
  loadLocaleSetting,
  loadTerminalHeightSetting,
  loadThemeSetting,
  normalizeTheme,
  saveTerminalHeightSetting,
} from "./settings-store.ts";

describe("settings-store (offline without DOM)", () => {
  it("normalizes theme values safely", () => {
    assert.equal(normalizeTheme("dark"), "dark");
    assert.equal(normalizeTheme("light"), "light");
    assert.equal(normalizeTheme("other"), "light");
    assert.equal(normalizeTheme(null), "light");
  });

  it("falls back safely when localStorage is unavailable", () => {
    assert.equal(loadLocaleSetting(), "ja");
    assert.equal(loadThemeSetting(), "light");
    assert.equal(loadTerminalHeightSetting(), DEFAULT_TERMINAL_HEIGHT);
  });

  it("clamps terminal height when saving invalid or out-of-range values", () => {
    assert.equal(saveTerminalHeightSetting(Number.NaN), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(saveTerminalHeightSetting(30), MIN_TERMINAL_HEIGHT);
    assert.equal(saveTerminalHeightSetting(999), MAX_TERMINAL_HEIGHT);
    assert.equal(saveTerminalHeightSetting(220), 220);
  });
});
