import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { TerminalRingBuffer } from "../core/terminal-buffer.ts";
import { TerminalCommandHistory } from "../core/terminal-history.ts";
import { clampTerminalHeight, computePtySize } from "../core/terminal-layout.ts";
import type { I18nStore } from "../i18n/i18n.ts";
import { loadTerminalHeightSetting, saveTerminalHeightSetting } from "./settings-store.ts";

interface TerminalOutputPayload {
  readonly session_id: number;
  readonly chunk: string;
}

interface TerminalExitPayload {
  readonly session_id: number;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export class TerminalPanel {
  readonly element: HTMLElement;
  private readonly resizerEl: HTMLDivElement;
  private readonly titleEl: HTMLElement;
  private readonly clearBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly ctrlCBtn: HTMLButtonElement;
  private readonly outputEl: HTMLPreElement;
  private readonly inputEl: HTMLInputElement;
  private readonly i18n: I18nStore;
  private readonly buffer = new TerminalRingBuffer();
  private readonly cmdHistory = new TerminalCommandHistory();
  private started = false;
  private disposed = false;
  private open = false;
  private heightPx: number;
  private activeSessionId: number | null = null;
  private startingPromise: Promise<boolean> | null = null;
  private renderScheduled = false;
  private resizeTimer: number | null = null;
  private unlistenOutput: (() => void) | null = null;
  private unlistenExit: (() => void) | null = null;
  private readonly onWindowResize: () => void;
  private readonly getActiveFileId: () => string | null;

  constructor(
    i18n: I18nStore,
    options: { readonly onClose: () => void; readonly getActiveFileId: () => string | null },
  ) {
    this.i18n = i18n;
    this.getActiveFileId = options.getActiveFileId;
    this.heightPx = clampTerminalHeight(loadTerminalHeightSetting(), window.innerHeight);

    this.element = document.createElement("section");
    this.element.className = "terminal-pane hidden";
    this.element.style.height = `${this.heightPx}px`;

    // 上端リサイズハンドル
    this.resizerEl = document.createElement("div");
    this.resizerEl.className = "term-resizer";
    this.bindResizer();

    const head = document.createElement("div");
    head.className = "term-header";
    this.titleEl = document.createElement("strong");
    const sub = document.createElement("span");
    sub.textContent = "powershell.exe -NoLogo -NoProfile";
    const spacer = document.createElement("span");
    spacer.className = "spacer";

    this.ctrlCBtn = document.createElement("button");
    this.ctrlCBtn.className = "term-btn";
    this.ctrlCBtn.addEventListener("click", () => {
      void this.sendRaw("\x03");
    });

    this.clearBtn = document.createElement("button");
    this.clearBtn.className = "term-btn";
    this.clearBtn.addEventListener("click", () => {
      this.buffer.clear();
      this.scheduleRender();
    });

    this.restartBtn = document.createElement("button");
    this.restartBtn.className = "term-btn";
    this.restartBtn.addEventListener("click", () => {
      void this.restart();
    });

    const closeBtn = document.createElement("button");
    closeBtn.className = "term-btn";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", options.onClose);

    head.append(this.titleEl, sub, spacer, this.ctrlCBtn, this.clearBtn, this.restartBtn, closeBtn);

    this.outputEl = document.createElement("pre");
    this.outputEl.className = "term-output";
    // テキスト選択コピー中でなければ出力欄クリックで入力欄へ自動フォーカス
    this.outputEl.addEventListener("click", () => {
      const sel = window.getSelection()?.toString() ?? "";
      if (!sel) this.inputEl.focus();
    });

    const inputRow = document.createElement("div");
    inputRow.className = "term-input-row";
    const prompt = document.createElement("span");
    prompt.className = "term-prompt";
    prompt.textContent = "PS>";
    this.inputEl = document.createElement("input");
    this.inputEl.className = "term-input";
    this.inputEl.type = "text";

    let imeComposing = false;
    this.inputEl.addEventListener("compositionstart", () => {
      imeComposing = true;
    });
    this.inputEl.addEventListener("compositionend", () => {
      imeComposing = false;
    });
    this.inputEl.addEventListener("input", () => {
      this.cmdHistory.resetCursor();
    });
    this.inputEl.addEventListener("keydown", (event) => {
      if (imeComposing || event.isComposing) return;
      if (event.key === "Enter") {
        const line = this.inputEl.value;
        this.inputEl.value = "";
        this.cmdHistory.push(line);
        void this.sendRaw(line + "\r\n");
      } else if (event.key === "ArrowUp") {
        const prev = this.cmdHistory.prev(this.inputEl.value);
        if (prev !== null) {
          event.preventDefault();
          this.inputEl.value = prev;
        }
      } else if (event.key === "ArrowDown") {
        const next = this.cmdHistory.next();
        if (next !== null) {
          event.preventDefault();
          this.inputEl.value = next;
        }
      }
    });

    inputRow.append(prompt, this.inputEl);
    this.element.append(this.resizerEl, head, this.outputEl, inputRow);

    this.onWindowResize = () => {
      const clamped = clampTerminalHeight(this.heightPx, window.innerHeight);
      if (clamped !== this.heightPx) {
        this.heightPx = clamped;
        this.element.style.height = `${this.heightPx}px`;
      }
      this.schedulePtyResize();
    };
    window.addEventListener("resize", this.onWindowResize);

    this.updateLabels();
  }

  private bindResizer(): void {
    this.resizerEl.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startY = event.clientY;
      const startH = this.heightPx;
      const onMove = (moveEvent: MouseEvent): void => {
        const next = clampTerminalHeight(startH + (startY - moveEvent.clientY), window.innerHeight);
        this.heightPx = next;
        this.element.style.height = `${next}px`;
        this.schedulePtyResize();
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("blur", onUp);
        saveTerminalHeightSetting(this.heightPx);
        this.sendPtyResize();
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      window.addEventListener("blur", onUp);
    });
  }

  private getPtySize() {
    const width = this.element.clientWidth || window.innerWidth;
    return computePtySize(width, this.heightPx);
  }

  private schedulePtyResize(): void {
    if (!this.open || !this.started) return;
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.resizeTimer = null;
      this.sendPtyResize();
    }, 100);
  }

  private sendPtyResize(): void {
    if (!this.open || !this.started || !isTauriRuntime()) return;
    const { cols, rows } = this.getPtySize();
    void invoke("terminal_resize", { cols, rows }).catch(() => {
      // 未起動時のレースは無視
    });
  }

  private scheduleRender(): void {
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    window.requestAnimationFrame(() => {
      this.renderScheduled = false;
      this.outputEl.textContent = this.buffer.toText();
      this.outputEl.scrollTop = this.outputEl.scrollHeight;
    });
  }

  private async ensureListeners(): Promise<void> {
    if (!this.unlistenOutput) {
      const fn = await listen<TerminalOutputPayload>("terminal-output", (event) => {
        if (this.disposed) return;
        if (this.activeSessionId !== null && event.payload.session_id !== this.activeSessionId) {
          return;
        }
        this.buffer.append(event.payload.chunk);
        this.scheduleRender();
      });
      if (this.disposed) {
        fn();
        return;
      }
      this.unlistenOutput = fn;
    }

    if (!this.unlistenExit) {
      const fn = await listen<TerminalExitPayload>("terminal-exit", (event) => {
        if (this.disposed) return;
        if (this.activeSessionId !== null && event.payload.session_id !== this.activeSessionId) {
          return;
        }
        this.started = false;
        this.activeSessionId = null;
        this.buffer.append("\n[shell exited]\n");
        this.scheduleRender();
      });
      if (this.disposed) {
        fn();
        return;
      }
      this.unlistenExit = fn;
    }
  }

  async ensureStarted(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.started) return true;
    if (this.startingPromise) return this.startingPromise;

    if (!isTauriRuntime()) {
      this.buffer.append("(Terminal requires the Tauri desktop runtime.)\n");
      this.scheduleRender();
      return false;
    }

    this.startingPromise = (async () => {
      try {
        await this.ensureListeners();
        if (this.disposed) return false;
        const { cols, rows } = this.getPtySize();
        const sessionId = await invoke<number>("terminal_start", {
          cols,
          rows,
          fileId: this.getActiveFileId(),
        });
        if (this.disposed) {
          void invoke("terminal_stop");
          return false;
        }
        this.activeSessionId = sessionId;
        this.started = true;
        return true;
      } catch {
        this.started = false;
        this.activeSessionId = null;
        this.buffer.append("[terminal_start_failed]\n");
        this.scheduleRender();
        return false;
      } finally {
        this.startingPromise = null;
      }
    })();

    return this.startingPromise;
  }

  async restart(): Promise<void> {
    if (this.disposed) return;
    if (isTauriRuntime()) {
      try {
        await invoke("terminal_stop");
      } catch {
        // ignore stop error
      }
    }
    this.started = false;
    this.activeSessionId = null;
    this.cmdHistory.clear();
    this.buffer.clear();
    this.scheduleRender();
    await this.ensureStarted();
  }

  private async sendRaw(data: string): Promise<void> {
    if (!isTauriRuntime()) return;
    const ok = await this.ensureStarted();
    if (!ok) return;
    try {
      await invoke("terminal_write", { data });
    } catch {
      this.buffer.append("[terminal_write_failed]\n");
      this.scheduleRender();
    }
  }

  updateLabels(): void {
    this.titleEl.textContent = this.i18n.t("terminal.title");
    this.clearBtn.textContent = this.i18n.t("terminal.clear");
    this.restartBtn.textContent = this.i18n.t("terminal.restart");
    this.ctrlCBtn.textContent = this.i18n.t("terminal.ctrlC");
    this.inputEl.placeholder = this.i18n.t("terminal.placeholder");
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.element.classList.toggle("hidden", !open);
    if (open) {
      this.heightPx = clampTerminalHeight(this.heightPx, window.innerHeight);
      this.element.style.height = `${this.heightPx}px`;
      void this.ensureStarted();
      this.inputEl.focus();
      this.schedulePtyResize();
    } else if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cmdHistory.clear();
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    window.removeEventListener("resize", this.onWindowResize);
    if (this.unlistenOutput) {
      this.unlistenOutput();
      this.unlistenOutput = null;
    }
    if (this.unlistenExit) {
      this.unlistenExit();
      this.unlistenExit = null;
    }
  }
}
