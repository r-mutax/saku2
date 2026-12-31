import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodeUtf8Document,
  detectLineEnding,
  encodeUtf8Document,
  normalizeLineEndings,
  wouldExceedEncodedLimit,
  wouldExceedFileLimit,
} from "./document.ts";

describe("document", () => {
  it("decodes and re-encodes UTF-8 without BOM preserving LF", () => {
    const raw = new TextEncoder().encode("hello\nworld\n");
    const res = decodeUtf8Document(raw);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.document.hasBom, false);
    assert.equal(res.document.lineEnding, "LF");
    assert.deepEqual(
      encodeUtf8Document(res.document.text, res.document),
      raw,
    );
  });

  it("handles empty, BOM-only, and double-BOM safely", () => {
    const empty = decodeUtf8Document(new Uint8Array([]));
    assert.equal(empty.ok, true);
    if (empty.ok) {
      assert.equal(empty.document.text, "");
      assert.equal(empty.document.hasBom, false);
      assert.equal(empty.document.lineEnding, "LF");
    }

    const bomOnly = new Uint8Array([0xef, 0xbb, 0xbf]);
    const resBomOnly = decodeUtf8Document(bomOnly);
    assert.equal(resBomOnly.ok, true);
    if (resBomOnly.ok) {
      assert.equal(resBomOnly.document.hasBom, true);
      assert.equal(resBomOnly.document.text, "");
      assert.deepEqual(encodeUtf8Document("", resBomOnly.document), bomOnly);
    }

    const doubleBom = new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61]);
    const resDouble = decodeUtf8Document(doubleBom);
    assert.equal(resDouble.ok, true);
    if (resDouble.ok) {
      assert.equal(resDouble.document.hasBom, true);
      assert.deepEqual(encodeUtf8Document(resDouble.document.text, resDouble.document), doubleBom);
    }
  });

  it("detects and preserves UTF-8 BOM and CRLF", () => {
    const body = new TextEncoder().encode("line1\r\nline2\r\n");
    const raw = new Uint8Array(3 + body.length);
    raw.set([0xef, 0xbb, 0xbf], 0);
    raw.set(body, 3);
    const res = decodeUtf8Document(raw);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.document.hasBom, true);
    assert.equal(res.document.lineEnding, "CRLF");
    assert.equal(res.document.text.startsWith("\ufeff"), false);
    assert.deepEqual(encodeUtf8Document(res.document.text, res.document), raw);
  });

  it("rejects NUL bytes, invalid UTF-8, and files exceeding limit", () => {
    assert.deepEqual(decodeUtf8Document(new Uint8Array([0x61, 0x00, 0x62])), {
      ok: false,
      reason: "binary_nul",
    });
    assert.deepEqual(decodeUtf8Document(new Uint8Array([0xff, 0xfe])), {
      ok: false,
      reason: "invalid_utf8",
    });
    assert.deepEqual(decodeUtf8Document(new Uint8Array([1, 2, 3, 4]), 3), {
      ok: false,
      reason: "too_large",
    });
  });

  it("detects line endings with CRLF tie-break and checks encoded byte limits", () => {
    assert.equal(detectLineEnding("a\r\nb\nc"), "CRLF");
    assert.equal(detectLineEnding("a\r\nb\r\nc\n"), "CRLF");
    assert.equal(detectLineEnding("a\nb\nc\r\n"), "LF");
    assert.equal(normalizeLineEndings("a\r\nb\rc", "LF"), "a\nb\nc");
    assert.equal(normalizeLineEndings("a\nb\r\nc", "CRLF"), "a\r\nb\r\nc");
    assert.equal(wouldExceedFileLimit("あ", 2), true);
    assert.equal(wouldExceedFileLimit("あ", 3), false);
    // LF 3B -> CRLF 4B + BOM 3B = 7B
    assert.equal(wouldExceedEncodedLimit("a\nb", { hasBom: true, lineEnding: "CRLF" }, 6), true);
    assert.equal(wouldExceedEncodedLimit("a\nb", { hasBom: true, lineEnding: "CRLF" }, 7), false);
  });
});
