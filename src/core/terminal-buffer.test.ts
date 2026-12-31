import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stripAnsiAndControl, TerminalRingBuffer } from "./terminal-buffer.ts";

describe("terminal-buffer", () => {
  it("strips ANSI CSI/OSC escapes and unsafe control characters", () => {
    const raw = "\x1b]0;Fake Title\x07\x1b[32mOK\x1b[0m\x08!\tdone\r\nnext";
    assert.equal(stripAnsiAndControl(raw), "OK!\tdone\nnext");
  });

  it("drops oldest lines when exceeding maxLines", () => {
    const buf = new TerminalRingBuffer({ maxLines: 5, maxBytes: 1024 * 1024 });
    for (let i = 1; i <= 10; i++) {
      buf.append(`line-${i}\n`);
    }
    assert.equal(buf.getLineCount(), 5);
    const out = buf.toText();
    assert.equal(out.includes("line-1\n"), false);
    assert.equal(out.includes("line-10"), true);
  });

  it("drops oldest lines when exceeding maxBytes and clamps huge single lines (ASCII + multibyte)", () => {
    const buf = new TerminalRingBuffer({ maxLines: 100, maxBytes: 100, maxLineChars: 40 });
    buf.append("A".repeat(200) + "\n");
    const first = buf.toText();
    assert.ok(first.includes("[truncated]"));
    assert.ok(buf.getTotalBytes() <= 100);

    for (let i = 0; i < 10; i++) {
      buf.append("0123456789abcdefghij\n");
    }
    assert.ok(buf.getTotalBytes() <= 100);

    const jpBuf = new TerminalRingBuffer({ maxLines: 10, maxBytes: 50, maxLineChars: 40 });
    jpBuf.append("あ".repeat(40));
    assert.ok(jpBuf.getTotalBytes() <= 50, `expected <= 50 bytes, got ${jpBuf.getTotalBytes()}`);
  });
});
