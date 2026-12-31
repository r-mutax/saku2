import type { LanguagePack } from "../types.ts";

export const pack: LanguagePack = {
  id: "json",
  name: "JSON",
  extensions: [".json", ".jsonc"],
  keywords: ["true", "false", "null"],
  types: [],
  lineComments: ["//"],
  blockComments: [{ open: "/*", close: "*/" }],
  stringDelimiters: ['"'],
  escapeChar: "\\",
  numberLiteral: true,
};
