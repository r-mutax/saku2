export type TokenKind =
  | "plain"
  | "keyword"
  | "type"
  | "string"
  | "comment"
  | "number"
  | "punct";

export interface BlockCommentDelimiter {
  readonly open: string;
  readonly close: string;
}

export interface SectionHeaderDelimiter {
  readonly open: string;
  readonly close: string;
}

export interface LanguagePack {
  readonly id: string;
  readonly name: string;
  readonly extensions: readonly string[];
  readonly keywords: readonly string[];
  readonly types: readonly string[];
  readonly lineComments: readonly string[];
  readonly blockComments: readonly BlockCommentDelimiter[];
  readonly stringDelimiters: readonly string[];
  readonly escapeChar?: string;
  readonly sectionHeader?: SectionHeaderDelimiter;
  readonly caseInsensitiveKeywords?: boolean;
  readonly numberLiteral?: boolean;
}

export interface SyntaxToken {
  readonly kind: TokenKind;
  readonly start: number;
  readonly end: number;
}

export type TokenizeFailureReason =
  | "too_many_bytes"
  | "too_many_tokens"
  | "line_too_long";

export type TokenizeResult =
  | { readonly ok: true; readonly tokens: readonly SyntaxToken[] }
  | { readonly ok: false; readonly reason: TokenizeFailureReason };

export type ValidatePackResult =
  | { readonly ok: true; readonly pack: LanguagePack }
  | { readonly ok: false; readonly reason: string };

export const SYNTAX_MAX_BYTES = 256 * 1024;
export const MAX_TOKENS = 25_000;
export const MAX_LINE_CHARS = 4_096;

export const PACK_LIMITS = {
  maxIdLength: 32,
  maxNameLength: 64,
  maxExtensions: 32,
  maxExtensionLength: 16,
  maxKeywords: 512,
  maxTypes: 512,
  maxWordLength: 64,
  maxLineComments: 8,
  maxBlockComments: 8,
  maxCommentDelimiterLength: 8,
  maxStringDelimiters: 8,
  maxStringDelimiterLength: 4,
  maxSectionDelimiterLength: 4,
} as const;
