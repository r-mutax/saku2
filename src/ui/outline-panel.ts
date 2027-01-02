import type { OutlineItem } from "../core/outline.ts";
import type { I18nStore } from "../i18n/i18n.ts";

export interface OutlinePanelCallbacks {
  readonly onJump: (item: OutlineItem) => void;
  readonly onClose: () => void;
}

export class OutlinePanel {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly i18n: I18nStore;
  private readonly callbacks: OutlinePanelCallbacks;

  constructor(i18n: I18nStore, callbacks: OutlinePanelCallbacks) {
    this.i18n = i18n;
    this.callbacks = callbacks;
    this.element = document.createElement("aside");
    this.element.className = "history-pane outline-pane hidden";

    const head = document.createElement("div");
    head.className = "history-head";
    this.titleEl = document.createElement("span");
    const closeBtn = document.createElement("button");
    closeBtn.className = "icon-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", callbacks.onClose);
    head.append(this.titleEl, closeBtn);

    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "history-body";
    this.element.append(head, this.bodyEl);
  }

  render(state: {
    readonly open: boolean;
    readonly items: readonly OutlineItem[];
    readonly truncated: boolean;
  }): void {
    this.element.classList.toggle("hidden", !state.open);
    this.titleEl.textContent = this.i18n.t("outline.title");
    if (!state.open) return;

    this.bodyEl.replaceChildren();

    if (state.truncated) {
      const warn = document.createElement("div");
      warn.className = "history-warn";
      warn.textContent = this.i18n.t("outline.truncated");
      this.bodyEl.appendChild(warn);
    }

    if (state.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "history-meta";
      empty.textContent = this.i18n.t("outline.empty");
      this.bodyEl.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "outline-list";
    for (const item of state.items) {
      const btn = document.createElement("button");
      btn.className = "outline-item";
      const indentPx = Math.min(item.level, 5) * 12;
      if (indentPx > 0) btn.style.paddingLeft = `${8 + indentPx}px`;

      const label = document.createElement("span");
      label.className = "outline-label";
      label.textContent = item.label;

      const line = document.createElement("span");
      line.className = "outline-line";
      line.textContent = `L${item.line}`;

      btn.append(label, line);
      btn.addEventListener("click", () => this.callbacks.onJump(item));
      list.appendChild(btn);
    }
    this.bodyEl.appendChild(list);
  }
}
