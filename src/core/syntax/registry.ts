import { validateLanguagePack } from "./tokenizer.ts";
import type { LanguagePack } from "./types.ts";

export type BuiltinPackId = "json" | "rust" | "typescript" | "cpp" | "ini";

const EXTENSION_TO_PACK: Readonly<Record<string, BuiltinPackId>> = {
  ".json": "json",
  ".jsonc": "json",
  ".rs": "rust",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".js": "typescript",
  ".jsx": "typescript",
  ".mjs": "typescript",
  ".cjs": "typescript",
  ".c": "cpp",
  ".h": "cpp",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".hxx": "cpp",
  ".ini": "ini",
  ".cfg": "ini",
  ".conf": "ini",
};

const packCache = new Map<BuiltinPackId, LanguagePack>();
const inFlightLoads = new Map<BuiltinPackId, Promise<LanguagePack | null>>();

function extractExtension(fileName: string): string | null {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) {
    // ".json" のような先頭ドット単体は拡張子として扱わない（".env" 等の誤爆防止）
    return null;
  }
  const slash = Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\"));
  if (dot <= slash + 1) return null;
  return fileName.slice(dot).toLowerCase();
}

export function resolvePackIdForFileName(fileName: string): BuiltinPackId | null {
  const ext = extractExtension(fileName);
  if (!ext) return null;
  return Object.prototype.hasOwnProperty.call(EXTENSION_TO_PACK, ext)
    ? EXTENSION_TO_PACK[ext]
    : null;
}

export function getCachedLanguagePack(packId: BuiltinPackId): LanguagePack | null {
  return packCache.get(packId) ?? null;
}

async function importPackModule(packId: BuiltinPackId): Promise<{ readonly pack: unknown }> {
  switch (packId) {
    case "json":
      return import("./packs/json.ts");
    case "rust":
      return import("./packs/rust.ts");
    case "typescript":
      return import("./packs/typescript.ts");
    case "cpp":
      return import("./packs/cpp.ts");
    case "ini":
      return import("./packs/ini.ts");
  }
}

/**
 * 指定パックをオンデマンドで動的 import() し、検証済みパックをメモリキャッシュして返す。
 */
export async function loadLanguagePack(packId: BuiltinPackId): Promise<LanguagePack | null> {
  const cached = packCache.get(packId);
  if (cached) return cached;

  const existing = inFlightLoads.get(packId);
  if (existing) return existing;

  const promise = importPackModule(packId)
    .then((mod) => {
      const validated = validateLanguagePack(mod.pack);
      if (!validated.ok) return null;
      packCache.set(packId, validated.pack);
      return validated.pack;
    })
    .catch(() => null)
    .finally(() => {
      inFlightLoads.delete(packId);
    });

  inFlightLoads.set(packId, promise);
  return promise;
}
