import type { I18nStore } from "../i18n/i18n.ts";

export interface FindBarCallbacks {
  readonly onQueryChange: (query: string, caseSensitive: boolean, wholeWord: boolean) => void;
  readonly onNext: () => void;
  readonly onPrev: () => void;
  readonly onReplaceOne: (replacement: string) => void;
  readonly onReplaceAll: (replacement: string) => void;
  readonly onClose: () => void;
}

export type FindBarMode = "find" | "replace";

export class FindBar {
  readonly element: HTMLDivElement;
  private readonly i18n: I18nStore;
  private readonly findInput: HTMLInputElement;
  private readonly replaceRow: HTMLDivElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly caseBtn: HTMLButtonElement;
  private readonly wordBtn: HTMLButtonElement;
  private readonly countEl: HTMLSpanElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly replaceBtn: HTMLButtonElement;
  private readonly replaceAllBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private open = false;
  private mode: FindBarMode = "find";
  private caseSensitive = false;
  private wholeWord = false;

  constructor(i18n: I18nStore, callbacks: FindBarCallbacks) {
    this.i18n = i18n;
    this.element = document.createElement("div");
    this.element.className = "find-bar hidden";

    const findRow = document.createElement("div");
    findRow.className = "find-row";

    this.findInput = document.createElement("input");
    this.findInput.type = "text";
    this.findInput.className = "find-input";
    this.findInput.addEventListener("input", () => {
      callbacks.onQueryChange(this.findInput.value, this.caseSensitive, this.wholeWord);
    });
    this.findInput.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.shiftKey) callbacks.onPrev();
        else callbacks.onNext();
      } else if (event.key === "Escape") {
        event.preventDefault();
        callbacks.onClose();
      }
    });

    this.caseBtn = document.createElement("button");
    this.caseBtn.type = "button";
    this.caseBtn.className = "mini-btn find-toggle";
    this.caseBtn.textContent = "Aa";
    this.caseBtn.addEventListener("click", () => {
      this.caseSensitive = !this.caseSensitive;
      this.caseBtn.classList.toggle("on", this.caseSensitive);
      callbacks.onQueryChange(this.findInput.value, this.caseSensitive, this.wholeWord);
    });

    this.wordBtn = document.createElement("button");
    this.wordBtn.type = "button";
    this.wordBtn.className = "mini-btn find-toggle";
    this.wordBtn.textContent = "W";
    this.wordBtn.addEventListener("click", () => {
      this.wholeWord = !this.wholeWord;
      this.wordBtn.classList.toggle("on", this.wholeWord);
      callbacks.onQueryChange(this.findInput.value, this.caseSensitive, this.wholeWord);
    });

    this.countEl = document.createElement("span");
    this.countEl.className = "find-count";

    this.prevBtn = document.createElement("button");
    this.prevBtn.type = "button";
    this.prevBtn.className = "mini-btn";
    this.prevBtn.textContent = "↑";
    this.prevBtn.addEventListener("click", () => callbacks.onPrev());

    this.nextBtn = document.createElement("button");
    this.nextBtn.type = "button";
    this.nextBtn.className = "mini-btn";
    this.nextBtn.textContent = "↓";
    this.nextBtn.addEventListener("click", () => callbacks.onNext());

    this.closeBtn = document.createElement("button");
    this.closeBtn.type = "button";
    this.closeBtn.className = "icon-close";
    this.closeBtn.textContent = "×";
    this.closeBtn.addEventListener("click", () => callbacks.onClose());

    findRow.append(
      this.findInput,
      this.caseBtn,
      this.wordBtn,
      this.countEl,
      this.prevBtn,
      this.nextBtn,
      this.closeBtn,
    );

    this.replaceRow = document.createElement("div");
    this.replaceRow.className = "find-row hidden";

    this.replaceInput = document.createElement("input");
    this.replaceInput.type = "text";
    this.replaceInput.className = "find-input";
    this.replaceInput.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        callbacks.onReplaceOne(this.replaceInput.value);
      } else if (event.key === "Escape") {
        event.preventDefault();
        callbacks.onClose();
      }
    });

    this.replaceBtn = document.createElement("button");
    this.replaceBtn.type = "button";
    this.replaceBtn.className = "mini-btn";
    this.replaceBtn.addEventListener("click", () =>
      callbacks.onReplaceOne(this.replaceInput.value),
    );

    this.replaceAllBtn = document.createElement("button");
    this.replaceAllBtn.type = "button";
    this.replaceAllBtn.className = "mini-btn";
    this.replaceAllBtn.addEventListener("click", () =>
      callbacks.onReplaceAll(this.replaceInput.value),
    );

    this.replaceRow.append(this.replaceInput, this.replaceBtn, this.replaceAllBtn);
    this.element.append(findRow, this.replaceRow);
    this.updateLabels();
  }

  isOpen(): boolean {
    return this.open;
  }

  getQuery(): string {
    return this.findInput.value;
  }

  getOptions(): { readonly caseSensitive: boolean; readonly wholeWord: boolean } {
    return { caseSensitive: this.caseSensitive, wholeWord: this.wholeWord };
  }

  show(mode: FindBarMode, initialQuery?: string): void {
    this.open = true;
    this.mode = mode;
    this.element.classList.remove("hidden");
    this.replaceRow.classList.toggle("hidden", mode !== "replace");
    if (initialQuery !== undefined) {
      this.findInput.value = initialQuery;
    }
    this.updateLabels();
    this.findInput.focus();
    this.findInput.select();
  }

  hide(): void {
    this.open = false;
    this.element.classList.add("hidden");
  }

  setMatchStatus(activeIndex: number, total: number, truncated: boolean): void {
    if (!this.findInput.value) {
      this.countEl.textContent = "";
      return;
    }
    if (total === 0) {
      this.countEl.textContent = "0 / 0";
      return;
    }
    const suffix = truncated ? "+" : "";
    this.countEl.textContent = `${activeIndex + 1} / ${total}${suffix}`;
  }

  updateLabels(): void {
    this.findInput.placeholder = this.i18n.t("find.placeholder");
    this.replaceInput.placeholder = this.i18n.t("find.replacePlaceholder");
    this.caseBtn.title = this.i18n.t("find.caseSensitive");
    this.wordBtn.title = this.i18n.t("find.wholeWord");
    this.prevBtn.title = this.i18n.t("find.prev");
    this.nextBtn.title = this.i18n.t("find.next");
    this.replaceBtn.textContent = this.i18n.t("find.replaceOne");
    this.replaceAllBtn.textContent = this.i18n.t("find.replaceAll");
    this.closeBtn.setAttribute("aria-label", this.i18n.t("settings.close"));
    this.replaceRow.classList.toggle("hidden", this.mode !== "replace");
  }
}
