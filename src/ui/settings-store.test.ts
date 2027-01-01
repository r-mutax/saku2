import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_TERMINAL_HEIGHT,
  MAX_TERMINAL_HEIGHT,
  MIN_TERMINAL_HEIGHT,
} from "../core/terminal-layout.ts";
import {
  computeLineHeightPx,
  DEFAULT_FONT_SIZE,
  loadEditorSettings,
  loadLocaleSetting,
  loadTerminalHeightSetting,
  loadThemeSetting,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  normalizeBoolean,
  normalizeFontFamily,
  normalizeFontSize,
  normalizeTabWidth,
  normalizeTheme,
  saveEditorSettings,
  saveTerminalHeightSetting,
} from "./settings-store.ts";

describe("settings-store (offline without DOM)", () => {
  it("normalizes theme values safely", () => {
    assert.equal(normalizeTheme("dark"), "dark");
    assert.equal(normalizeTheme("light"), "light");
    assert.equal(normalizeTheme("other"), "light");
    assert.equal(normalizeTheme(null), "light");
  });

  it("normalizes editor preferences safely", () => {
    assert.equal(normalizeTabWidth(4), 4);
    assert.equal(normalizeTabWidth("4"), 4);
    assert.equal(normalizeTabWidth(8), 2);
    assert.equal(normalizeTabWidth(null), 2);

    assert.equal(normalizeBoolean("1"), true);
    assert.equal(normalizeBoolean("true"), true);
    assert.equal(normalizeBoolean("0", true), false);
    assert.equal(normalizeBoolean(null, true), true);

    assert.equal(normalizeFontSize("16"), 16);
    assert.equal(normalizeFontSize(null), DEFAULT_FONT_SIZE);
    assert.equal(normalizeFontSize(""), DEFAULT_FONT_SIZE);
    assert.equal(normalizeFontSize(4), MIN_FONT_SIZE);
    assert.equal(normalizeFontSize(100), MAX_FONT_SIZE);
    assert.equal(normalizeFontSize("bad"), DEFAULT_FONT_SIZE);
    assert.equal(computeLineHeightPx(13), 22);

    assert.equal(normalizeFontFamily("biz"), "biz");
    assert.equal(normalizeFontFamily("unknown-font"), "cascadia");
  });

  it("falls back safely when localStorage is unavailable", () => {
    assert.equal(loadLocaleSetting(), "ja");
    assert.equal(loadThemeSetting(), "light");
    assert.equal(loadTerminalHeightSetting(), DEFAULT_TERMINAL_HEIGHT);
    assert.deepEqual(loadEditorSettings(), {
      tabWidth: 2,
      insertSpaces: false,
      showWhitespace: false,
      fontSize: DEFAULT_FONT_SIZE,
      fontFamily: "cascadia",
    });
  });

  it("clamps terminal height and editor settings when saving", () => {
    assert.equal(saveTerminalHeightSetting(Number.NaN), DEFAULT_TERMINAL_HEIGHT);
    assert.equal(saveTerminalHeightSetting(30), MIN_TERMINAL_HEIGHT);
    assert.equal(saveTerminalHeightSetting(999), MAX_TERMINAL_HEIGHT);
    assert.equal(saveTerminalHeightSetting(220), 220);

    assert.deepEqual(
      saveEditorSettings({
        tabWidth: 4,
        insertSpaces: true,
        showWhitespace: true,
        fontSize: 99,
        fontFamily: "consolas",
      }),
      {
        tabWidth: 4,
        insertSpaces: true,
        showWhitespace: true,
        fontSize: MAX_FONT_SIZE,
        fontFamily: "consolas",
      },
    );
  });
});
