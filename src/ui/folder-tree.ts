import type { FolderTreeModel, TreeEntry } from "../core/folder-tree-model.ts";
import type { I18nStore } from "../i18n/i18n.ts";

export interface FolderTreeCallbacks {
  readonly onToggleDir: (entry: TreeEntry) => void;
  readonly onOpenFile: (entry: TreeEntry) => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}

export class FolderTreePanel {
  readonly element: HTMLElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly refreshBtn: HTMLButtonElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly i18n: I18nStore;
  private readonly callbacks: FolderTreeCallbacks;

  constructor(i18n: I18nStore, callbacks: FolderTreeCallbacks) {
    this.i18n = i18n;
    this.callbacks = callbacks;

    this.element = document.createElement("aside");
    this.element.className = "tree-pane hidden";

    const head = document.createElement("div");
    head.className = "tree-head";
    this.titleEl = document.createElement("span");
    this.titleEl.className = "tree-title";

    const actions = document.createElement("div");
    actions.className = "tree-actions";
    this.refreshBtn = document.createElement("button");
    this.refreshBtn.className = "icon-close";
    this.refreshBtn.textContent = "↻";
    this.refreshBtn.addEventListener("click", callbacks.onRefresh);

    this.closeBtn = document.createElement("button");
    this.closeBtn.className = "icon-close";
    this.closeBtn.textContent = "×";
    this.closeBtn.addEventListener("click", callbacks.onClose);

    actions.append(this.refreshBtn, this.closeBtn);
    head.append(this.titleEl, actions);

    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "tree-body";
    this.element.append(head, this.bodyEl);
  }

  render(visible: boolean, model: FolderTreeModel): void {
    const show = visible && model.rootId !== null;
    this.element.classList.toggle("hidden", !show);
    if (!show) return;

    this.titleEl.textContent = model.rootName || this.i18n.t("tree.title");
    this.refreshBtn.title = this.i18n.t("tree.refresh");
    this.closeBtn.title = this.i18n.t("tree.close");

    this.bodyEl.replaceChildren();

    if (model.hasError()) {
      const err = document.createElement("div");
      err.className = "tree-meta";
      err.textContent = this.i18n.t("tree.error");
      this.bodyEl.appendChild(err);
      return;
    }

    if (model.isRootLoading()) {
      const loading = document.createElement("div");
      loading.className = "tree-meta";
      loading.textContent = this.i18n.t("tree.loading");
      this.bodyEl.appendChild(loading);
      return;
    }

    if (model.isAnyTruncated()) {
      const note = document.createElement("div");
      note.className = "tree-warn";
      note.textContent = this.i18n.t("tree.truncated");
      this.bodyEl.appendChild(note);
    }

    const nodes = model.flatten();
    if (nodes.length === 0) {
      const empty = document.createElement("div");
      empty.className = "tree-meta";
      empty.textContent = this.i18n.t("tree.empty");
      this.bodyEl.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "tree-list";
    for (const node of nodes) {
      const btn = document.createElement("button");
      btn.className = "tree-item" + (node.entry.kind === "dir" ? " is-dir" : "");
      btn.style.paddingLeft = `${10 + node.depth * 14}px`;

      const twisty = document.createElement("span");
      twisty.className = "tree-twisty";
      if (node.entry.kind === "dir") {
        twisty.textContent = node.loading ? "…" : node.expanded ? "▾" : "▸";
      } else {
        twisty.textContent = "";
      }

      const name = document.createElement("span");
      name.className = "tree-name";
      name.textContent = node.entry.name;

      btn.append(twisty, name);

      if (node.entry.sensitive) {
        const badge = document.createElement("span");
        badge.className = "tree-badge";
        badge.textContent = this.i18n.t("tree.sensitive");
        btn.appendChild(badge);
      }

      btn.addEventListener("click", () => {
        if (node.entry.kind === "dir") this.callbacks.onToggleDir(node.entry);
        else this.callbacks.onOpenFile(node.entry);
      });
      list.appendChild(btn);
    }
    this.bodyEl.appendChild(list);
  }
}
