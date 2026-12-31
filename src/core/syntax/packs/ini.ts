import type { LanguagePack } from "../types.ts";

export const pack: LanguagePack = {
  id: "ini",
  name: "INI",
  extensions: [".ini", ".cfg", ".conf"],
  keywords: ["true", "false", "yes", "no", "on", "off", "null", "none"],
  types: [],
  lineComments: [";", "#"],
  blockComments: [],
  stringDelimiters: ['"', "'"],
  escapeChar: "\\",
  sectionHeader: { open: "[", close: "]" },
  caseInsensitiveKeywords: true,
  numberLiteral: true,
};
