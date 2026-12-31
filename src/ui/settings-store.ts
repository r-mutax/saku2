import {
  clampStoredTerminalHeight,
  DEFAULT_TERMINAL_HEIGHT,
} from "../core/terminal-layout.ts";
import { normalizeLocale } from "../i18n/i18n.ts";
import type { Locale } from "../i18n/i18n.ts";

export type ThemeMode = "light" | "dark";

const KEY_LOCALE = "saku2.locale";
const KEY_THEME = "saku2.theme";
const KEY_TERMINAL_HEIGHT = "saku2.terminalHeight";

export function normalizeTheme(raw: unknown): ThemeMode {
  return raw === "dark" ? "dark" : "light";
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
