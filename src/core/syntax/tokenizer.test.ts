import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tokenize, validateLanguagePack } from "./tokenizer.ts";
import { MAX_LINE_CHARS, MAX_TOKENS, SYNTAX_MAX_BYTES } from "./types.ts";
import type { LanguagePack, SyntaxToken } from "./types.ts";

const samplePack: LanguagePack = {
  id: "sample",
  name: "Sample",
  extensions: [".smp"],
  keywords: ["const", "return", "true", "false"],
  types: ["string", "number"],
  lineComments: ["//"],
  blockComments: [{ open: "/*", close: "*/" }],
  stringDelimiters: ['"', "'"],
  escapeChar: "\\",
};

function sliceTokens(text: string, tokens: readonly SyntaxToken[]) {
  return tokens.map((t) => ({ kind: t.kind, value: text.slice(t.start, t.end) }));
}

function assertCoversTextExactly(text: string, tokens: readonly SyntaxToken[]): void {
  let cursor = 0;
  for (const token of tokens) {
    assert.equal(token.start, cursor);
    assert.ok(token.end > token.start);
    cursor = token.end;
  }
  assert.equal(cursor, text.length);
}

describe("validateLanguagePack", () => {
  it("accepts a valid pack and strips unknown fields", () => {
    const res = validateLanguagePack({
      ...samplePack,
      extensions: [".SMP", ".s2"],
      extraUnknown: 123,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.pack.extensions, [".smp", ".s2"]);
    assert.equal("extraUnknown" in res.pack, false);
  });

  it("rejects forbidden color, css, and regex fields", () => {
    for (const key of ["color", "css", "style", "regex", "pattern", "script", "innerHTML"]) {
      const res = validateLanguagePack({ ...samplePack, [key]: "bad" });
      assert.equal(res.ok, false, `expected ${key} to be rejected`);
    }
  });

  it("rejects reserved ids, empty delimiters, and oversized arrays", () => {
    assert.equal(validateLanguagePack({ ...samplePack, id: "__proto__" }).ok, false);
    assert.equal(validateLanguagePack({ ...samplePack, id: "BadId" }).ok, false);
    assert.equal(validateLanguagePack({ ...samplePack, lineComments: [""] }).ok, false);
    assert.equal(validateLanguagePack({ ...samplePack, stringDelimiters: [""] }).ok, false);
    assert.equal(
      validateLanguagePack({ ...samplePack, blockComments: [{ open: "/*", close: "" }] }).ok,
      false,
    );
    assert.equal(
      validateLanguagePack({ ...samplePack, keywords: Array(513).fill("k") }).ok,
      false,
    );
  });
});

describe("tokenize", () => {
  it("tokenizes keywords, types, strings, comments, numbers, and punct without gaps", () => {
    const code = 'const msg: string = "hi \\"js\\""; // note\n/* block */\nreturn 42 + 0xff + 1.5e2;\n';
    const res = tokenize(code, samplePack);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assertCoversTextExactly(code, res.tokens);

    const sliced = sliceTokens(code, res.tokens);
    assert.ok(sliced.some((t) => t.kind === "keyword" && t.value === "const"));
    assert.ok(sliced.some((t) => t.kind === "type" && t.value === "string"));
    assert.ok(sliced.some((t) => t.kind === "string" && t.value === '"hi \\"js\\""'));
    assert.ok(sliced.some((t) => t.kind === "comment" && t.value === "// note"));
    assert.ok(sliced.some((t) => t.kind === "comment" && t.value === "/* block */"));
    assert.ok(sliced.some((t) => t.kind === "number" && t.value === "42"));
    assert.ok(sliced.some((t) => t.kind === "number" && t.value === "0xff"));
    assert.ok(sliced.some((t) => t.kind === "number" && t.value === "1.5e2"));
  });

  it("merges adjacent plain tokens into a single span", () => {
    const code = "foo   bar\nあいう";
    const res = tokenize(code, samplePack);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.tokens.length, 1);
    assert.equal(res.tokens[0].kind, "plain");
    assertCoversTextExactly(code, res.tokens);
  });

  it("supports line-start section headers and case-insensitive keywords", () => {
    const iniPack: LanguagePack = {
      id: "ini-test",
      name: "INI",
      extensions: [".ini"],
      keywords: ["true", "false"],
      types: [],
      lineComments: [";", "#"],
      blockComments: [],
      stringDelimiters: ['"'],
      sectionHeader: { open: "[", close: "]" },
      caseInsensitiveKeywords: true,
    };
    const code = "; comment\n[server]\nenabled = TRUE\nport = 8080\n";
    const res = tokenize(code, iniPack);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assertCoversTextExactly(code, res.tokens);
    const sliced = sliceTokens(code, res.tokens);
    assert.ok(sliced.some((t) => t.kind === "comment" && t.value === "; comment"));
    assert.ok(sliced.some((t) => t.kind === "type" && t.value === "[server]"));
    assert.ok(sliced.some((t) => t.kind === "keyword" && t.value === "TRUE"));
    assert.ok(sliced.some((t) => t.kind === "number" && t.value === "8080"));
  });

  it("rejects Rust range dots as part of numbers", () => {
    const code = "0..10";
    const res = tokenize(code, samplePack);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(sliceTokens(code, res.tokens), [
      { kind: "number", value: "0" },
      { kind: "punct", value: ".." },
      { kind: "number", value: "10" },
    ]);
  });

  it("enforces SYNTAX_MAX_BYTES for both ASCII and multi-byte UTF-8", () => {
    const asciiTooLarge = "a".repeat(SYNTAX_MAX_BYTES + 1);
    assert.deepEqual(tokenize(asciiTooLarge, samplePack), {
      ok: false,
      reason: "too_many_bytes",
    });

    // 3-byte Japanese characters: length is below SYNTAX_MAX_BYTES but UTF-8 bytes exceed it
    const utf8Units = Math.floor(SYNTAX_MAX_BYTES / 3) + 10;
    const utf8TooLarge = "あ".repeat(utf8Units);
    assert.ok(utf8TooLarge.length < SYNTAX_MAX_BYTES);
    assert.deepEqual(tokenize(utf8TooLarge, samplePack), {
      ok: false,
      reason: "too_many_bytes",
    });
  });

  it("enforces MAX_LINE_CHARS even inside strings and comments", () => {
    const longLine = "a".repeat(MAX_LINE_CHARS + 1);
    assert.deepEqual(tokenize(longLine, samplePack), {
      ok: false,
      reason: "line_too_long",
    });

    const longString = '"' + "x".repeat(MAX_LINE_CHARS) + '"';
    assert.deepEqual(tokenize(longString, samplePack), {
      ok: false,
      reason: "line_too_long",
    });
  });

  it("enforces MAX_TOKENS cleanly without partial output", () => {
    // Each "1 " produces 2 tokens (number + plain); keep lines short
    const line = "1 ".repeat(100) + "\n";
    const manyLines = line.repeat(Math.ceil((MAX_TOKENS + 100) / 200));
    const res = tokenize(manyLines, samplePack);
    assert.deepEqual(res, {
      ok: false,
      reason: "too_many_tokens",
    });
  });
});
