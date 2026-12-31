import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMarkdown, sanitizeMarkdownUrl } from "./markdown.ts";

describe("markdown", () => {
  it("parses core blocks and inline nodes into an AST", () => {
    const md = [
      "# Title",
      "",
      "Hello **bold** and *italic* and `code`.",
      "",
      "- item 1",
      "- item 2",
      "",
      "1. first",
      "2. second",
      "",
      "> quote",
      "",
      "---",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const doc = parseMarkdown(md);
    assert.equal(doc.truncated, false);
    assert.deepEqual(
      doc.blocks.map((b) => b.type),
      ["heading", "paragraph", "list", "list", "blockquote", "hr", "code_block"],
    );
    const list1 = doc.blocks[2];
    const list2 = doc.blocks[3];
    assert.equal(list1.type === "list" && list1.ordered, false);
    assert.equal(list2.type === "list" && list2.ordered, true);
  });

  it("keeps raw HTML as plain text and rejects dangerous or malformed URLs", () => {
    assert.equal(sanitizeMarkdownUrl("https://example.com/path"), "https://example.com/path");
    assert.equal(sanitizeMarkdownUrl("http://localhost:1420/"), "http://localhost:1420/");
    assert.equal(sanitizeMarkdownUrl("javascript:alert(1)"), null);
    assert.equal(sanitizeMarkdownUrl("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(sanitizeMarkdownUrl("vbscript:msgbox(1)"), null);
    assert.equal(sanitizeMarkdownUrl("https://user:pass@example.com/"), null);
    assert.equal(sanitizeMarkdownUrl("java\tscript:alert(1)"), null);

    const doc = parseMarkdown(
      "<script>alert(1)</script> [bad](javascript:alert(1)) [first] text [second](https://example.com/a(b))",
    );
    const para = doc.blocks[0];
    assert.equal(para.type, "paragraph");
    if (para.type !== "paragraph") return;
    assert.equal(
      para.children.some((n) => n.type === "link" && n.href.startsWith("javascript:")),
      false,
    );
    const okLink = para.children.find((n) => n.type === "link");
    assert.deepEqual(okLink, {
      type: "link",
      label: "second",
      href: "https://example.com/a(b)",
    });
  });

  it("handles unbalanced fences and large unmatched '[' input without hanging", () => {
    const unbalanced = "```js\nconst a = 1;";
    const docFence = parseMarkdown(unbalanced);
    assert.equal(docFence.blocks[0].type, "code_block");

    const started = Date.now();
    const evil = "[".repeat(50_000);
    const docEvil = parseMarkdown(evil);
    assert.equal(docEvil.blocks.length, 1);
    assert.ok(Date.now() - started < 500, "parseInline took too long on unmatched '['");
  });

  it("strictly enforces maxNodes budget across flushText, flushParagraph, and lists", () => {
    const countNodes = (source: string, limit: number): number => {
      const doc = parseMarkdown(source, limit);
      let total = 0;
      const walkInline = (items: readonly { type: string; children?: readonly unknown[] }[]): void => {
        for (const n of items) {
          total++;
          if (n.children) walkInline(n.children as { type: string; children?: readonly unknown[] }[]);
        }
      };
      for (const b of doc.blocks) {
        total++;
        if (b.type === "list") {
          for (const item of b.items) {
            total++;
            walkInline(item);
          }
        } else if ("children" in b) {
          walkInline(b.children);
        }
      }
      return total;
    };

    const mixed = "a `b` **c** *d*\n\n- i1\n- i2\n- i3\n\n# H\n\npara";
    for (const limit of [1, 2, 3, 5, 8]) {
      assert.ok(countNodes(mixed, limit) <= limit, `exceeded limit ${limit}`);
    }
  });
});
