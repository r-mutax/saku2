export const MAX_TERMINAL_HISTORY = 50;

/**
 * ターミナル入力欄のメモリ限定コマンド履歴。
 * 機密コマンドのディスク残留を防ぐため永続化しない。
 */
export class TerminalCommandHistory {
  private items: string[] = [];
  private cursor: number | null = null;
  private draft = "";
  private readonly maxItems: number;

  constructor(maxItems = MAX_TERMINAL_HISTORY) {
    this.maxItems = maxItems;
  }

  push(raw: string): void {
    const cmd = raw.trim();
    this.resetCursor();
    if (!cmd) return;
    if (this.items.length > 0 && this.items[this.items.length - 1] === cmd) {
      return;
    }
    this.items.push(cmd);
    while (this.items.length > this.maxItems) {
      this.items.shift();
    }
  }

  prev(currentInput: string): string | null {
    if (this.items.length === 0) return null;
    if (this.cursor === null) {
      this.draft = currentInput;
      this.cursor = this.items.length - 1;
      return this.items[this.cursor];
    }
    if (this.cursor > 0) {
      this.cursor--;
    }
    return this.items[this.cursor];
  }

  next(): string | null {
    if (this.cursor === null) return null;
    if (this.cursor < this.items.length - 1) {
      this.cursor++;
      return this.items[this.cursor];
    }
    this.cursor = null;
    return this.draft;
  }

  resetCursor(): void {
    this.cursor = null;
    this.draft = "";
  }

  clear(): void {
    this.items = [];
    this.resetCursor();
  }

  getSize(): number {
    return this.items.length;
  }
}
