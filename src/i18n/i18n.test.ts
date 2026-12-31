import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EN_MESSAGES } from "./en.ts";
import { I18nStore, normalizeLocale, translate } from "./i18n.ts";
import { JA_MESSAGES } from "./ja.ts";
import type { MessageKey } from "./ja.ts";

describe("i18n", () => {
  it("keeps ja and en dictionary keys identical and non-empty", () => {
    const jaKeys = Object.keys(JA_MESSAGES).sort();
    const enKeys = Object.keys(EN_MESSAGES).sort();
    assert.deepEqual(enKeys, jaKeys);
    for (const key of jaKeys as MessageKey[]) {
      assert.ok(JA_MESSAGES[key].length > 0, `empty ja key: ${key}`);
      assert.ok(EN_MESSAGES[key].length > 0, `empty en key: ${key}`);
    }
  });

  it("falls back safely to ja for invalid locale values", () => {
    assert.equal(normalizeLocale("en"), "en");
    assert.equal(normalizeLocale("ja"), "ja");
    assert.equal(normalizeLocale("fr"), "ja");
    assert.equal(normalizeLocale(null), "ja");
    assert.equal(normalizeLocale(123), "ja");
    assert.equal(translate("en", "menu.file"), "File");
    assert.equal(translate("ja", "menu.file"), "ファイル");
  });

  it("notifies subscribers immediately on locale toggle", () => {
    const store = new I18nStore("ja");
    const seen: string[] = [];
    const unsubscribe = store.subscribe((loc) => seen.push(loc));
    assert.equal(store.t("menu.view"), "表示");
    store.toggleLocale();
    assert.equal(store.t("menu.view"), "View");
    store.setLocale("en");
    assert.deepEqual(seen, ["en"]);
    unsubscribe();
    store.toggleLocale();
    assert.deepEqual(seen, ["en"]);
  });
});
