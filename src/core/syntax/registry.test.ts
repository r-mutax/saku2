import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getCachedLanguagePack,
  loadLanguagePack,
  resolvePackIdForFileName,
} from "./registry.ts";
import type { BuiltinPackId } from "./registry.ts";
import { validateLanguagePack } from "./tokenizer.ts";

const ALL_PACK_IDS: readonly BuiltinPackId[] = ["json", "rust", "typescript", "cpp", "ini"];

describe("syntax registry", () => {
  it("resolves known extensions case-insensitively and returns null for unknown names", () => {
    assert.equal(resolvePackIdForFileName("package.json"), "json");
    assert.equal(resolvePackIdForFileName("CONFIG.JSONC"), "json");
    assert.equal(resolvePackIdForFileName("src/main.rs"), "rust");
    assert.equal(resolvePackIdForFileName("editor.ts"), "typescript");
    assert.equal(resolvePackIdForFileName("App.TSX"), "typescript");
    assert.equal(resolvePackIdForFileName("script.mjs"), "typescript");
    assert.equal(resolvePackIdForFileName("main.c"), "cpp");
    assert.equal(resolvePackIdForFileName("widget.hpp"), "cpp");
    assert.equal(resolvePackIdForFileName("engine.CXX"), "cpp");
    assert.equal(resolvePackIdForFileName("settings.ini"), "ini");
    assert.equal(resolvePackIdForFileName("app.cfg"), "ini");
    assert.equal(resolvePackIdForFileName("nginx.conf"), "ini");

    assert.equal(resolvePackIdForFileName("README.md"), null);
    assert.equal(resolvePackIdForFileName("Makefile"), null);
    assert.equal(resolvePackIdForFileName(".env"), null);
    assert.equal(resolvePackIdForFileName(".json"), null);
    assert.equal(resolvePackIdForFileName("dir/.json"), null);
    assert.equal(resolvePackIdForFileName("dir.ts/file"), null);
    assert.equal(resolvePackIdForFileName("notes.txt"), null);
    assert.equal(resolvePackIdForFileName("foo.constructor"), null);
    assert.equal(resolvePackIdForFileName("foo.__proto__"), null);
  });

  it("loads, validates, and caches all built-in packs", async () => {
    for (const id of ALL_PACK_IDS) {
      const first = await loadLanguagePack(id);
      assert.ok(first, `expected pack ${id} to load`);
      const revalidated = validateLanguagePack(first);
      assert.equal(revalidated.ok, true, `expected pack ${id} to pass validation`);
      assert.equal(first.id, id);

      const second = await loadLanguagePack(id);
      assert.equal(second, first, `expected pack ${id} to be reused from cache`);
      assert.equal(getCachedLanguagePack(id), first);
    }
  });
});
