import { EN_MESSAGES } from "./en.ts";
import { JA_MESSAGES } from "./ja.ts";
import type { MessageKey } from "./ja.ts";

export type Locale = "ja" | "en";

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = {
  ja: JA_MESSAGES,
  en: EN_MESSAGES,
};

export function normalizeLocale(raw: unknown): Locale {
  return raw === "en" ? "en" : "ja";
}

export function translate(locale: Locale, key: MessageKey): string {
  const dict = DICTIONARIES[normalizeLocale(locale)];
  if (Object.hasOwn(dict, key)) {
    const value = dict[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  const fallbackDict: Record<MessageKey, string> = JA_MESSAGES;
  if (Object.hasOwn(fallbackDict, key)) {
    const fallback = fallbackDict[key];
    if (typeof fallback === "string" && fallback.length > 0) return fallback;
  }
  return key;
}

export class I18nStore {
  private locale: Locale;
  private listeners = new Set<(locale: Locale) => void>();

  constructor(initial: unknown = "ja") {
    this.locale = normalizeLocale(initial);
  }

  getLocale(): Locale {
    return this.locale;
  }

  setLocale(next: unknown): void {
    const normalized = normalizeLocale(next);
    if (normalized === this.locale) return;
    this.locale = normalized;
    for (const listener of this.listeners) {
      listener(this.locale);
    }
  }

  toggleLocale(): Locale {
    const next: Locale = this.locale === "ja" ? "en" : "ja";
    this.setLocale(next);
    return next;
  }

  t(key: MessageKey): string {
    return translate(this.locale, key);
  }

  subscribe(listener: (locale: Locale) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export type { MessageKey };
