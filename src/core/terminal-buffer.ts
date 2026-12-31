export const TERMINAL_MAX_LINES = 2_000;
export const TERMINAL_MAX_BYTES = 1024 * 1024;
export const TERMINAL_MAX_LINE_CHARS = 4_096;
const TRUNCATE_MARKER = "… [truncated]";

const textEncoder = new TextEncoder();

// OSC (ESC ] ... BEL/ST), DCS/PM/APC, CSI (ESC [ ... final), 2-char ESC
const OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
const DCS_RE = /\x1b[P_^][^\x1b]*(?:\x1b\\)?/g;
const CSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ESC_SINGLE_RE = /\x1b[@-Z\\-_]/g;
// タブ (\x09) と改行 (\x0a) を除く制御文字を除去
const CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export function stripAnsiAndControl(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(OSC_RE, "")
    .replace(DCS_RE, "")
    .replace(CSI_RE, "")
    .replace(ESC_SINGLE_RE, "")
    .replace(CTRL_RE, "");
}

function byteLen(str: string): number {
  return textEncoder.encode(str).byteLength;
}

function clampLine(line: string, maxChars: number): string {
  if (line.length <= maxChars) return line;
  const keep = Math.max(0, maxChars - TRUNCATE_MARKER.length);
  return line.slice(0, keep) + TRUNCATE_MARKER;
}

/**
 * UTF-8 バイト長上限に厳密に収まるよう先頭から切り詰める（サロゲートペア非分断）。
 */
function clampLineToBytes(line: string, maxBytes: number): string {
  if (byteLen(line) <= maxBytes) return line;
  const markerBytes = byteLen(TRUNCATE_MARKER);
  if (maxBytes <= markerBytes) {
    let out = "";
    let used = 0;
    for (const ch of line) {
      const b = byteLen(ch);
      if (used + b > maxBytes) break;
      out += ch;
      used += b;
    }
    return out;
  }
  const budget = maxBytes - markerBytes;
  let out = "";
  let used = 0;
  for (const ch of line) {
    const b = byteLen(ch);
    if (used + b > budget) break;
    out += ch;
    used += b;
  }
  return out + TRUNCATE_MARKER;
}

export interface TerminalBufferLimits {
  readonly maxLines?: number;
  readonly maxBytes?: number;
  readonly maxLineChars?: number;
}

/**
 * プレーンテキスト端末用リングバッファ。
 * - 行数上限（2,000 行）/ バイト上限（1 MiB）超過時は先頭（最古行）から破棄する。
 * - 改行なしの巨大単一行は `4,096` 文字で切り詰める。
 */
export class TerminalRingBuffer {
  private lines: string[] = [""];
  private lineBytes: number[] = [0];
  private totalBytes = 0;
  private readonly maxLines: number;
  private readonly maxBytes: number;
  private readonly maxLineChars: number;

  constructor(limits?: TerminalBufferLimits) {
    this.maxLines = limits?.maxLines ?? TERMINAL_MAX_LINES;
    this.maxBytes = limits?.maxBytes ?? TERMINAL_MAX_BYTES;
    this.maxLineChars = limits?.maxLineChars ?? TERMINAL_MAX_LINE_CHARS;
  }

  append(rawChunk: string): void {
    const cleaned = stripAnsiAndControl(rawChunk);
    if (!cleaned) return;
    const parts = cleaned.split("\n");

    const lastIdx = this.lines.length - 1;
    const mergedFirst = clampLine(this.lines[lastIdx] + parts[0], this.maxLineChars);
    const mergedBytes = byteLen(mergedFirst);
    this.totalBytes += mergedBytes - this.lineBytes[lastIdx];
    this.lines[lastIdx] = mergedFirst;
    this.lineBytes[lastIdx] = mergedBytes;

    for (let i = 1; i < parts.length; i++) {
      const clamped = clampLine(parts[i], this.maxLineChars);
      const b = byteLen(clamped) + 1;
      this.lines.push(clamped);
      this.lineBytes.push(b);
      this.totalBytes += b;
    }

    this.evictOldest();
  }

  private evictOldest(): void {
    while (
      this.lines.length > 1 &&
      (this.lines.length > this.maxLines || this.totalBytes > this.maxBytes)
    ) {
      const dropped = this.lineBytes.shift() ?? 0;
      this.lines.shift();
      this.totalBytes -= dropped;
    }
    if (this.totalBytes > this.maxBytes && this.lines.length === 1) {
      const clamped = clampLineToBytes(
        clampLine(this.lines[0], this.maxLineChars),
        this.maxBytes,
      );
      this.lines[0] = clamped;
      this.lineBytes[0] = byteLen(clamped);
      this.totalBytes = this.lineBytes[0];
    }
  }

  clear(): void {
    this.lines = [""];
    this.lineBytes = [0];
    this.totalBytes = 0;
  }

  getLineCount(): number {
    return this.lines.length;
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }

  toText(): string {
    return this.lines.join("\n");
  }
}
