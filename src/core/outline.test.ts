import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractOutline, MAX_OUTLINE_ITEMS } from "./outline.ts";
import { loadLanguagePack } from "./syntax/registry.ts";
import { SYNTAX_MAX_BYTES } from "./syntax/types.ts";

describe("outline", () => {
  it("extracts Markdown headings while ignoring fenced code blocks", () => {
    const md = [
      "# Title",
      "```bash",
      "# not a heading",
      "```",
      "## Section A",
      "~~~md",
      "### also ignored",
      "~~~",
      "### Sub",
    ].join("\n");

    const res = extractOutline(md, "README.md", null);
    assert.equal(res.truncated, false);
    assert.deepEqual(
      res.items.map((item) => ({ label: item.label, line: item.line, level: item.level })),
      [
        { label: "Title", line: 1, level: 0 },
        { label: "Section A", line: 5, level: 1 },
        { label: "Sub", line: 9, level: 2 },
      ],
    );
  });

  it("extracts INI sections and excludes comments", async () => {
    const iniPack = await loadLanguagePack("ini");
    assert.ok(iniPack);
    const ini = "; [ignored]\n[server]\nport = 8080\n[database]\n";
    const res = extractOutline(ini, "app.ini", iniPack);
    assert.equal(res.truncated, false);
    assert.deepEqual(
      res.items.map((i) => ({ label: i.label, line: i.line })),
      [
        { label: "[server]", line: 2 },
        { label: "[database]", line: 4 },
      ],
    );
  });

  it("extracts Rust and TypeScript symbols while ignoring comments and strings", async () => {
    const rustPack = await loadLanguagePack("rust");
    const tsPack = await loadLanguagePack("typescript");
    assert.ok(rustPack && tsPack);

    const rustCode = [
      "// fn commented_out() {}",
      'let s = "struct Ignored {}";',
      "pub struct App {}",
      "impl App {",
      "  pub fn run() {}",
      "}",
    ].join("\n");
    const rsRes = extractOutline(rustCode, "main.rs", rustPack);
    assert.deepEqual(
      rsRes.items.map((i) => ({ label: i.label, line: i.line })),
      [
        { label: "struct App", line: 3 },
        { label: "impl App", line: 4 },
        { label: "fn run", line: 5 },
      ],
    );

    const tsCode = [
      "/* class Ignored {} */",
      "export interface Config {}",
      "export function start() {}",
      "class Worker {}",
    ].join("\n");
    const tsRes = extractOutline(tsCode, "app.ts", tsPack);
    assert.deepEqual(
      tsRes.items.map((i) => ({ label: i.label, line: i.line })),
      [
        { label: "interface Config", line: 2 },
        { label: "function start", line: 3 },
        { label: "class Worker", line: 4 },
      ],
    );
  });

  it("enforces MAX_OUTLINE_ITEMS and SYNTAX_MAX_BYTES caps", () => {
    const manyHeadings = Array.from({ length: MAX_OUTLINE_ITEMS + 20 }, (_, i) => `# H${i}`).join(
      "\n",
    );
    const res = extractOutline(manyHeadings, "doc.md", null);
    assert.equal(res.items.length, MAX_OUTLINE_ITEMS);
    assert.equal(res.truncated, true);

    const oversized = "# a\n".repeat(Math.ceil(SYNTAX_MAX_BYTES / 4) + 10);
    assert.deepEqual(extractOutline(oversized, "big.md", null), {
      items: [],
      truncated: true,
    });
  });
});
