import type { TabWidth } from "../core/editor-indent.ts";
import {
  clampStoredTerminalHeight,
  DEFAULT_TERMINAL_HEIGHT,
} from "../core/terminal-layout.ts";
import { normalizeLocale } from "../i18n/i18n.ts";
import type { Locale } from "../i18n/i18n.ts";

export type ThemeMode = "light" | "dark";
export type FontFamilyId = "cascadia" | "consolas" | "biz" | "msgothic" | "system";

export interface EditorSettings {
  readonly tabWidth: TabWidth;
  readonly insertSpaces: boolean;
  readonly showWhitespace: boolean;
  readonly fontSize: number;
  readonly fontFamily: FontFamilyId;
}

export const DEFAULT_FONT_SIZE = 13;
export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 28;
export const FONT_SIZE_OPTIONS: readonly number[] = [11, 12, 13, 14, 15, 16, 18, 20];

export const FONT_FAMILY_OPTIONS: ReadonlyArray<{
  readonly id: FontFamilyId;
  readonly label: string;
  readonly cssStack: string;
}> = [
  {
    id: "cascadia",
    label: "Cascadia Mono",
    cssStack: '"Cascadia Mono", "Consolas", "BIZ UDGothic", monospace',
  },
  {
    id: "consolas",
    label: "Consolas",
    cssStack: '"Consolas", "Cascadia Mono", "BIZ UDGothic", monospace',
  },
  {
    id: "biz",
    label: "BIZ UDGothic",
    cssStack: '"BIZ UDGothic", "Cascadia Mono", "Consolas", monospace',
  },
  {
    id: "msgothic",
    label: "MS Gothic",
    cssStack: '"MS Gothic", "Consolas", monospace',
  },
  {
    id: "system",
    label: "System Monospace",
    cssStack: 'ui-monospace, "Cascadia Mono", "Consolas", monospace',
  },
];

const KEY_LOCALE = "saku2.locale";
const KEY_THEME = "saku2.theme";
const KEY_TERMINAL_HEIGHT = "saku2.terminalHeight";
const KEY_TAB_WIDTH = "saku2.tabWidth";
const KEY_INSERT_SPACES = "saku2.insertSpaces";
const KEY_SHOW_WHITESPACE = "saku2.showWhitespace";
const KEY_FONT_SIZE = "saku2.fontSize";
const KEY_FONT_FAMILY = "saku2.fontFamily";

export function normalizeTheme(raw: unknown): ThemeMode {
  return raw === "dark" ? "dark" : "light";
}

export function normalizeTabWidth(raw: unknown): TabWidth {
  return raw === 4 || raw === "4" ? 4 : 2;
}

export function normalizeBoolean(raw: unknown, fallback = false): boolean {
  if (raw === true || raw === "true" || raw === "1") return true;
  if (raw === false || raw === "false" || raw === "0") return false;
  return fallback;
}

export function normalizeFontSize(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_FONT_SIZE;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_FONT_SIZE;
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(num)));
}

export function normalizeFontFamily(raw: unknown): FontFamilyId {
  for (const option of FONT_FAMILY_OPTIONS) {
    if (option.id === raw) return option.id;
  }
  return "cascadia";
}

export function getFontFamilyCss(id: FontFamilyId): string {
  for (const option of FONT_FAMILY_OPTIONS) {
    if (option.id === id) return option.cssStack;
  }
  return FONT_FAMILY_OPTIONS[0].cssStack;
}

export function computeLineHeightPx(fontSize: number): number {
  return Math.round(normalizeFontSize(fontSize) * 1.69);
}

function safeGetItem(key: string): string | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(key, value);
  } catch {
    // ストレージ不可環境では無視してメモリ上のみ動作
  }
}

export function loadLocaleSetting(): Locale {
  return normalizeLocale(safeGetItem(KEY_LOCALE));
}

export function saveLocaleSetting(locale: Locale): void {
  safeSetItem(KEY_LOCALE, normalizeLocale(locale));
}

export function loadThemeSetting(): ThemeMode {
  return normalizeTheme(safeGetItem(KEY_THEME));
}

export function saveThemeSetting(theme: ThemeMode): void {
  safeSetItem(KEY_THEME, normalizeTheme(theme));
}

export function loadTerminalHeightSetting(): number {
  const raw = safeGetItem(KEY_TERMINAL_HEIGHT);
  return raw === null ? DEFAULT_TERMINAL_HEIGHT : clampStoredTerminalHeight(raw);
}

export function saveTerminalHeightSetting(heightPx: number): number {
  const clamped = clampStoredTerminalHeight(heightPx);
  safeSetItem(KEY_TERMINAL_HEIGHT, String(clamped));
  return clamped;
}

export function loadEditorSettings(): EditorSettings {
  return {
    tabWidth: normalizeTabWidth(safeGetItem(KEY_TAB_WIDTH)),
    insertSpaces: normalizeBoolean(safeGetItem(KEY_INSERT_SPACES), false),
    showWhitespace: normalizeBoolean(safeGetItem(KEY_SHOW_WHITESPACE), false),
    fontSize: normalizeFontSize(safeGetItem(KEY_FONT_SIZE)),
    fontFamily: normalizeFontFamily(safeGetItem(KEY_FONT_FAMILY)),
  };
}

export function saveEditorSettings(settings: EditorSettings): EditorSettings {
  const normalized: EditorSettings = {
    tabWidth: normalizeTabWidth(settings.tabWidth),
    insertSpaces: normalizeBoolean(settings.insertSpaces, false),
    showWhitespace: normalizeBoolean(settings.showWhitespace, false),
    fontSize: normalizeFontSize(settings.fontSize),
    fontFamily: normalizeFontFamily(settings.fontFamily),
  };
  safeSetItem(KEY_TAB_WIDTH, String(normalized.tabWidth));
  safeSetItem(KEY_INSERT_SPACES, normalized.insertSpaces ? "1" : "0");
  safeSetItem(KEY_SHOW_WHITESPACE, normalized.showWhitespace ? "1" : "0");
  safeSetItem(KEY_FONT_SIZE, String(normalized.fontSize));
  safeSetItem(KEY_FONT_FAMILY, normalized.fontFamily);
  return normalized;
}
