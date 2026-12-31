import { normalizeLocale } from "../i18n/i18n.ts";
import type { Locale } from "../i18n/i18n.ts";

export type ThemeMode = "light" | "dark";

const KEY_LOCALE = "saku2.locale";
const KEY_THEME = "saku2.theme";

export function normalizeTheme(raw: unknown): ThemeMode {
  return raw === "dark" ? "dark" : "light";
}

function safeGetItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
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
