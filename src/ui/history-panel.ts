import type { HistoryBranchEntry } from "../core/types.ts";
import type { I18nStore } from "../i18n/i18n.ts";

export interface HistoryPanelCallbacks {
  readonly onJump: (nodeId: number) => void;
  readonly onClose: () => void;
}

export class HistoryPanel {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly i18n: I18nStore;
  private readonly callbacks: HistoryPanelCallbacks;

  constructor(i18n: I18nStore, callbacks: HistoryPanelCallbacks) {
    this.i18n = i18n;
    this.callbacks = callbacks;
    this.element = document.createElement("aside");
    this.element.className = "history-pane hidden";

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
    readonly entries: readonly HistoryBranchEntry[];
    readonly leafCount: number;
    readonly diffBytes: number;
    readonly degraded: boolean;
  }): void {
    this.element.classList.toggle("hidden", !state.open);
    this.titleEl.textContent = this.i18n.t("history.title");
    if (!state.open) return;

    this.bodyEl.replaceChildren();
    const meta = document.createElement("div");
    meta.className = "history-meta";
    const kib = (state.diffBytes / 1024).toFixed(1);
    const isJa = this.i18n.getLocale() === "ja";
    meta.textContent = isJa
      ? `リーフ ${state.leafCount} / 10 · 差分 ${kib} KiB / 5 MiB`
      : `Leaves ${state.leafCount} / 10 · Diff ${kib} KiB / 5 MiB`;
    this.bodyEl.appendChild(meta);

    if (state.degraded) {
      const warn = document.createElement("div");
      warn.className = "history-warn";
      warn.textContent = this.i18n.t("history.degraded");
      this.bodyEl.appendChild(warn);
    }

    if (state.entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "history-meta";
      empty.textContent = this.i18n.t("history.empty");
      this.bodyEl.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "branch-list";
    for (const entry of state.entries) {
      const btn = document.createElement("button");
      btn.className = "branch-node" + (entry.isCurrent ? " active" : "");
      const indentPx = Math.min(entry.depth, 4) * 14;
      if (indentPx > 0) btn.style.paddingLeft = `${8 + indentPx}px`;

      const dot = document.createElement("span");
      dot.className = "node-dot" + (entry.isSaved ? " saved" : "");

      const info = document.createElement("div");
      info.className = "node-info";
      const top = document.createElement("div");
      top.className = "node-top";
      const label = document.createElement("span");
      label.textContent =
        `b${entry.branchId}` + (entry.isSaved ? ` · ${this.i18n.t("history.saved")}` : "");
      const time = document.createElement("span");
      time.textContent = entry.timestamp
        ? new Date(entry.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : "--:--";
      top.append(label, time);

      const preview = document.createElement("div");
      preview.className = "node-preview";
      preview.textContent = entry.preview;

      info.append(top, preview);
      btn.append(dot, info);
      btn.addEventListener("click", () => this.callbacks.onJump(entry.id));
      list.appendChild(btn);
    }
    this.bodyEl.appendChild(list);
  }
}
