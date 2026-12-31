import "./styles.css";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BranchHistory } from "./core/branch-history.ts";
import {
  decodeUtf8Document,
  encodeUtf8Document,
  wouldExceedEncodedLimit,
} from "./core/document.ts";
import { formatTabTitle, TabManager } from "./core/tabs.ts";
import { I18nStore } from "./i18n/i18n.ts";
import type { MessageKey } from "./i18n/i18n.ts";
import { EditorView } from "./ui/editor-view.ts";
import { HistoryPanel } from "./ui/history-panel.ts";
import { renderMarkdownPreview } from "./ui/markdown-preview.ts";
import { MenuBar } from "./ui/menu-bar.ts";
import {
  loadLocaleSetting,
  loadThemeSetting,
  saveLocaleSetting,
  saveThemeSetting,
} from "./ui/settings-store.ts";
import type { ThemeMode } from "./ui/settings-store.ts";
import { attachShortcuts } from "./ui/shortcuts.ts";
import { TerminalPanel } from "./ui/terminal-panel.ts";

interface OpenedFilePayload {
  readonly file_id: string;
  readonly display_name: string;
  readonly bytes: number[];
}

interface SavedHandlePayload {
  readonly file_id: string;
  readonly display_name: string;
}

type PaneMode = "edit" | "md";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

class Saku2App {
  private readonly root: HTMLElement;
  private readonly i18n: I18nStore;
  private readonly tabs = new TabManager();
  private readonly histories = new Map<string, BranchHistory>();
  private readonly degradedTabs = new Set<string>();
  private readonly paneViews = new Map<"left" | "right", { tabId: string; view: EditorView }>();

  private theme: ThemeMode;
  private split = false;
  private splitRatio = 52;
  private leftTabId: string | null = null;
  private rightTabId: string | null = null;
  private leftMode: PaneMode = "edit";
  private rightMode: PaneMode = "md";
  private activeSide: "left" | "right" = "left";
  private historyOpen = false;
  private terminalOpen = false;
  private mdSyncTimer: number | null = null;
  private exitConfirmed = false;
  private unlistenClose: (() => void) | null = null;

  private readonly titleFileEl: HTMLSpanElement;
  private readonly menuBar: MenuBar;
  private readonly noticeBar: HTMLDivElement;
  private readonly noticeMsgEl: HTMLSpanElement;
  private readonly tabBar: HTMLDivElement;
  private readonly panesContainer: HTMLDivElement;
  private readonly historyPanel: HistoryPanel;
  private readonly terminalPanel: TerminalPanel;
  private readonly statusEncEl: HTMLSpanElement;
  private readonly statusEolEl: HTMLButtonElement;
  private readonly statusPosEl: HTMLSpanElement;
  private readonly statusLimitEl: HTMLSpanElement;
  private readonly statusHistoryBtn: HTMLButtonElement;
  private readonly statusTermBtn: HTMLButtonElement;

  constructor(root: HTMLElement) {
    this.root = root;
    this.i18n = new I18nStore(loadLocaleSetting());
    this.theme = loadThemeSetting();
    document.documentElement.dataset.theme = this.theme;

    // 広々ドラッグ可能タイトルバー（案 A1）
    const titlebar = document.createElement("header");
    titlebar.className = "titlebar";
    const titleBrand = document.createElement("div");
    titleBrand.className = "title-brand";
    titleBrand.setAttribute("data-tauri-drag-region", "");
    const logo = document.createElement("span");
    logo.className = "logo";
    logo.textContent = "Saku";
    const sup = document.createElement("sup");
    sup.textContent = "2";
    logo.appendChild(sup);
    this.titleFileEl = document.createElement("span");
    titleBrand.append(logo, this.titleFileEl);

    const dragArea = document.createElement("div");
    dragArea.className = "title-drag-area";
    dragArea.setAttribute("data-tauri-drag-region", "");

    const winControls = document.createElement("div");
    winControls.className = "win-controls";
    const minBtn = this.makeWinBtn("─", "", () => {
      if (isTauriRuntime()) void getCurrentWindow().minimize();
    });
    const maxBtn = this.makeWinBtn("□", "", () => {
      if (isTauriRuntime()) void getCurrentWindow().toggleMaximize();
    });
    const closeBtn = this.makeWinBtn("✕", "close", () => {
      void this.requestExit();
    });
    winControls.append(minBtn, maxBtn, closeBtn);
    titlebar.append(titleBrand, dragArea, winControls);

    // メニューバー
    this.menuBar = new MenuBar(this.i18n, {
      onNew: () => this.createNewTab(),
      onOpen: () => void this.openFileDialog(),
      onSave: () => void this.saveActiveTab(),
      onSaveAs: () => void this.saveAsActiveTab(),
      onCloseTab: () => void this.closeActiveTab(),
      onUndo: () => this.performUndo(),
      onRedo: () => this.performRedo(),
      onToggleSplit: () => this.toggleSplit(),
      onToggleTheme: () => this.toggleTheme(),
      onToggleLocale: () => this.toggleLocale(),
      onToggleHistory: () => this.toggleHistory(),
      onToggleTerminal: () => this.toggleTerminal(),
    });

    // 通知バー
    this.noticeBar = document.createElement("div");
    this.noticeBar.className = "notice-bar hidden";
    this.noticeMsgEl = document.createElement("span");
    const noticeSpacer = document.createElement("span");
    noticeSpacer.className = "spacer";
    const noticeClose = document.createElement("button");
    noticeClose.className = "icon-close";
    noticeClose.textContent = "×";
    noticeClose.addEventListener("click", () => this.clearNotice());
    this.noticeBar.append(this.noticeMsgEl, noticeSpacer, noticeClose);

    // タブバー
    this.tabBar = document.createElement("div");
    this.tabBar.className = "tabbar";
    this.tabBar.setAttribute("role", "tablist");

    // 作業領域
    const workspace = document.createElement("div");
    workspace.className = "workspace";
    this.panesContainer = document.createElement("div");
    this.panesContainer.className = "panes-container";

    this.historyPanel = new HistoryPanel(this.i18n, {
      onJump: (nodeId) => this.jumpHistory(nodeId),
      onClose: () => {
        this.historyOpen = false;
        this.renderChrome();
      },
    });
    workspace.append(this.panesContainer, this.historyPanel.element);

    // 埋め込みターミナル
    this.terminalPanel = new TerminalPanel(this.i18n, {
      onClose: () => {
        this.terminalOpen = false;
        this.renderChrome();
      },
      getActiveFileId: () => this.getActiveTab()?.fileId ?? null,
    });

    // ステータスバー
    const statusbar = document.createElement("div");
    statusbar.className = "statusbar";
    this.statusEncEl = document.createElement("span");
    this.statusEolEl = document.createElement("button");
    this.statusEolEl.className = "status-btn";
    this.statusEolEl.addEventListener("click", () => this.toggleLineEnding());
    this.statusPosEl = document.createElement("span");
    this.statusPosEl.textContent = "Ln 1, Col 1";
    this.statusLimitEl = document.createElement("span");
    const statusSpacer = document.createElement("span");
    statusSpacer.className = "spacer";
    this.statusHistoryBtn = document.createElement("button");
    this.statusHistoryBtn.className = "status-btn";
    this.statusHistoryBtn.addEventListener("click", () => this.toggleHistory());
    this.statusTermBtn = document.createElement("button");
    this.statusTermBtn.className = "status-btn";
    this.statusTermBtn.addEventListener("click", () => this.toggleTerminal());
    statusbar.append(
      this.statusEncEl,
      this.statusEolEl,
      this.statusPosEl,
      this.statusLimitEl,
      statusSpacer,
      this.statusHistoryBtn,
      this.statusTermBtn,
    );

    this.root.append(
      titlebar,
      this.menuBar.element,
      this.noticeBar,
      this.tabBar,
      workspace,
      this.terminalPanel.element,
      statusbar,
    );

    // 言語切替では EditorView を破棄せず Chrome ラベルのみ更新してキャレット/IME を守る
    this.i18n.subscribe(() => {
      this.terminalPanel.updateLabels();
      this.updatePaneHeaderLabels();
      this.renderChrome();
    });

    attachShortcuts({
      onNew: () => this.createNewTab(),
      onOpen: () => void this.openFileDialog(),
      onSave: () => void this.saveActiveTab(),
      onSaveAs: () => void this.saveAsActiveTab(),
      onToggleHistory: () => this.toggleHistory(),
      onToggleTerminal: () => this.toggleTerminal(),
      onToggleSplit: () => this.toggleSplit(),
    });

    if (isTauriRuntime()) {
      void getCurrentWindow()
        .onCloseRequested(async (event) => {
          if (this.exitConfirmed) {
            this.cleanupBeforeExit();
            return;
          }
          if (this.tabs.hasDirtyTabs() && !window.confirm(this.i18n.t("dialog.unsavedExit"))) {
            event.preventDefault();
            return;
          }
          this.exitConfirmed = true;
          this.cleanupBeforeExit();
          try {
            await invoke("terminal_stop");
          } catch {
            // ignore stop error
          }
        })
        .then((unlisten) => {
          this.unlistenClose = unlisten;
        });
    }

    this.createNewTab();
  }

  private cleanupBeforeExit(): void {
    if (this.mdSyncTimer !== null) {
      window.clearTimeout(this.mdSyncTimer);
      this.mdSyncTimer = null;
    }
    this.terminalPanel.dispose();
    this.menuBar.dispose();
    if (this.unlistenClose) {
      this.unlistenClose();
      this.unlistenClose = null;
    }
  }

  private makeWinBtn(label: string, extraClass: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.className = extraClass ? `win-btn ${extraClass}` : "win-btn";
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    return btn;
  }

  private showNotice(key: MessageKey): void {
    this.noticeMsgEl.textContent = this.i18n.t(key);
    this.noticeBar.classList.remove("hidden");
  }

  private clearNotice(): void {
    this.noticeMsgEl.textContent = "";
    this.noticeBar.classList.add("hidden");
  }

  private getActiveTabId(): string | null {
    return this.activeSide === "right" && this.split ? this.rightTabId : this.leftTabId;
  }

  private getActiveTab() {
    const id = this.getActiveTabId();
    return id ? this.tabs.getTabs().find((t) => t.id === id) ?? null : null;
  }

  private getHistory(tabId: string): BranchHistory | null {
    return this.histories.get(tabId) ?? null;
  }

  private createNewTab(): void {
    const res = this.tabs.openTab({
      title: this.i18n.t("tab.untitled"),
      lineEnding: "LF",
      hasBom: false,
    });
    if (!res.ok) {
      this.showNotice("error.maxTabs");
      return;
    }
    this.histories.set(res.tab.id, new BranchHistory("", undefined, Date.now()));
    if (this.activeSide === "right" && this.split) {
      this.rightTabId = res.tab.id;
      this.rightMode = "edit";
    } else {
      this.leftTabId = res.tab.id;
      this.leftMode = "edit";
    }
    this.renderAll();
  }

  private async openFileDialog(): Promise<void> {
    if (!isTauriRuntime()) {
      this.showNotice("error.openFailed");
      return;
    }
    try {
      const opened = await invoke<OpenedFilePayload | null>("fs_open_dialog");
      if (!opened) return;

      // すでに開いている同一 file_id なら未保存編集を上書きせずフォーカスする
      const existing = this.tabs.getTabs().find((t) => t.fileId === opened.file_id);
      if (existing) {
        if (this.activeSide === "right" && this.split) this.rightTabId = existing.id;
        else this.leftTabId = existing.id;
        this.tabs.setActiveTab(existing.id);
        this.renderAll();
        return;
      }

      const decoded = decodeUtf8Document(new Uint8Array(opened.bytes));
      if (!decoded.ok) {
        await invoke("fs_close_handle", { fileId: opened.file_id });
        if (decoded.reason === "too_large") this.showNotice("error.tooLarge");
        else if (decoded.reason === "binary_nul") this.showNotice("error.binaryFile");
        else this.showNotice("error.invalidUtf8");
        return;
      }
      const res = this.tabs.openTab({
        title: opened.display_name,
        fileId: opened.file_id,
        hasBom: decoded.document.hasBom,
        lineEnding: decoded.document.lineEnding,
      });
      if (!res.ok) {
        await invoke("fs_close_handle", { fileId: opened.file_id });
        this.showNotice("error.maxTabs");
        return;
      }
      this.histories.set(
        res.tab.id,
        new BranchHistory(decoded.document.text, undefined, Date.now()),
      );
      this.degradedTabs.delete(res.tab.id);
      if (this.activeSide === "right" && this.split) {
        this.rightTabId = res.tab.id;
        this.rightMode = "edit";
      } else {
        this.leftTabId = res.tab.id;
        this.leftMode = "edit";
      }
      this.clearNotice();
      this.renderAll();
    } catch {
      this.showNotice("error.openFailed");
    }
  }

  private async saveActiveTab(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab) return;
    if (!tab.fileId) {
      await this.saveAsActiveTab();
      return;
    }
    if (!isTauriRuntime()) {
      this.showNotice("error.saveFailed");
      return;
    }
    const history = this.getHistory(tab.id);
    if (!history) return;
    const text = history.getText();
    if (wouldExceedEncodedLimit(text, { hasBom: tab.hasBom, lineEnding: tab.lineEnding })) {
      this.showNotice("error.tooLarge");
      return;
    }
    const encoded = encodeUtf8Document(text, { hasBom: tab.hasBom, lineEnding: tab.lineEnding });
    try {
      await invoke("fs_save", { fileId: tab.fileId, bytes: Array.from(encoded) });
      history.markSaved();
      this.tabs.markSaved(tab.id);
      this.clearNotice();
      this.renderChrome();
    } catch {
      this.showNotice("error.saveFailed");
    }
  }

  private async saveAsActiveTab(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || !isTauriRuntime()) {
      this.showNotice("error.saveFailed");
      return;
    }
    const history = this.getHistory(tab.id);
    if (!history) return;
    const text = history.getText();
    if (wouldExceedEncodedLimit(text, { hasBom: tab.hasBom, lineEnding: tab.lineEnding })) {
      this.showNotice("error.tooLarge");
      return;
    }
    const encoded = encodeUtf8Document(text, { hasBom: tab.hasBom, lineEnding: tab.lineEnding });
    try {
      const saved = await invoke<SavedHandlePayload | null>("fs_save_as_dialog", {
        bytes: Array.from(encoded),
        suggestedName: tab.title,
      });
      if (!saved) return;
      const oldFileId = tab.fileId;
      const bound = this.tabs.setFileBinding(tab.id, saved.file_id, saved.display_name);
      if (!bound) {
        this.showNotice("error.saveFailed");
        return;
      }
      if (oldFileId && oldFileId !== saved.file_id) {
        void invoke("fs_close_handle", { fileId: oldFileId });
      }
      history.markSaved();
      this.tabs.markSaved(tab.id);
      this.clearNotice();
      this.renderChrome();
    } catch {
      this.showNotice("error.saveFailed");
    }
  }

  private async closeTabById(tabId: string): Promise<void> {
    const tab = this.tabs.getTabs().find((t) => t.id === tabId);
    if (!tab) return;
    let res = this.tabs.closeTab(tabId, false);
    if (res.needsConfirm) {
      if (!window.confirm(this.i18n.t("dialog.unsavedTab"))) return;
      res = this.tabs.closeTab(tabId, true);
    }
    if (!res.closed) return;
    if (tab.fileId && isTauriRuntime()) {
      void invoke("fs_close_handle", { fileId: tab.fileId });
    }
    this.histories.delete(tabId);
    this.degradedTabs.delete(tabId);
    if (this.leftTabId === tabId) this.leftTabId = res.nextActiveTabId;
    if (this.rightTabId === tabId) {
      this.rightTabId = res.nextActiveTabId;
      if (!this.rightTabId) this.split = false;
    }
    if (this.tabs.getTabs().length === 0) {
      this.createNewTab();
      return;
    }
    this.renderAll();
  }

  private async closeActiveTab(): Promise<void> {
    const id = this.getActiveTabId();
    if (id) await this.closeTabById(id);
  }

  private async requestExit(): Promise<void> {
    if (this.tabs.hasDirtyTabs()) {
      if (!window.confirm(this.i18n.t("dialog.unsavedExit"))) return;
    }
    this.exitConfirmed = true;
    this.cleanupBeforeExit();
    if (isTauriRuntime()) {
      try {
        await invoke("terminal_stop");
      } catch {
        // ignore stop error
      }
      await getCurrentWindow().close();
    }
  }

  private syncTabViews(
    tabId: string,
    text: string,
    selection?: { readonly start: number; readonly end: number },
    scroll?: { readonly top: number; readonly left: number },
    sourceView?: EditorView,
  ): void {
    for (const entry of this.paneViews.values()) {
      if (entry.tabId !== tabId || entry.view === sourceView) continue;
      const keepSel = sourceView ? entry.view.getSelection() : selection;
      const keepScroll = sourceView ? entry.view.getScroll() : scroll;
      entry.view.applyValue(text, keepSel, keepScroll);
    }
  }

  private performUndo(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const h = this.getHistory(tab.id);
    if (!h) return;
    const moved = h.undo();
    if (!moved.moved) return;
    this.tabs.syncDirty(tab.id, moved.isDirty);
    this.syncTabViews(tab.id, moved.text, moved.selection, moved.scroll);
    this.scheduleMdSync(tab.id);
    this.renderChrome();
  }

  private performRedo(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const h = this.getHistory(tab.id);
    if (!h) return;
    const moved = h.redo();
    if (!moved.moved) return;
    this.tabs.syncDirty(tab.id, moved.isDirty);
    this.syncTabViews(tab.id, moved.text, moved.selection, moved.scroll);
    this.scheduleMdSync(tab.id);
    this.renderChrome();
  }

  private jumpHistory(nodeId: number): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const h = this.getHistory(tab.id);
    if (!h) return;
    const moved = h.jumpTo(nodeId);
    if (!moved.moved) return;
    this.tabs.syncDirty(tab.id, moved.isDirty);
    this.syncTabViews(tab.id, moved.text, moved.selection, moved.scroll);
    this.scheduleMdSync(tab.id);
    this.renderChrome();
  }

  private toggleSplit(): void {
    this.split = !this.split;
    if (this.split) {
      this.rightTabId = this.leftTabId;
      const tab = this.leftTabId
        ? this.tabs.getTabs().find((t) => t.id === this.leftTabId)
        : null;
      this.rightMode = tab && tab.title.toLowerCase().endsWith(".md") ? "md" : "edit";
    } else {
      this.activeSide = "left";
    }
    this.renderAll();
  }

  private toggleTheme(): void {
    this.theme = this.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = this.theme;
    saveThemeSetting(this.theme);
    this.renderChrome();
  }

  private toggleLocale(): void {
    const next = this.i18n.toggleLocale();
    saveLocaleSetting(next);
  }

  private toggleHistory(): void {
    this.historyOpen = !this.historyOpen;
    this.renderChrome();
  }

  private toggleTerminal(): void {
    this.terminalOpen = !this.terminalOpen;
    this.terminalPanel.setOpen(this.terminalOpen);
    this.renderChrome();
  }

  private toggleLineEnding(): void {
    const tab = this.getActiveTab();
    if (!tab) return;
    const h = this.getHistory(tab.id);
    const next = tab.lineEnding === "CRLF" ? "LF" : "CRLF";
    this.tabs.setLineEnding(tab.id, next, h?.isDirty() ?? false);
    this.renderChrome();
  }

  private scheduleMdSync(tabId: string): void {
    if (this.mdSyncTimer !== null) {
      window.clearTimeout(this.mdSyncTimer);
    }
    this.mdSyncTimer = window.setTimeout(() => {
      this.mdSyncTimer = null;
      const h = this.getHistory(tabId);
      if (!h) return;
      if (this.split && this.leftTabId === tabId && this.leftMode === "md") {
        const el = this.panesContainer.querySelector("[data-pane='left'] .md-scroll");
        if (el instanceof HTMLElement) renderMarkdownPreview(h.getText(), el);
      }
      if (this.split && this.rightTabId === tabId && this.rightMode === "md") {
        const el = this.panesContainer.querySelector("[data-pane='right'] .md-scroll");
        if (el instanceof HTMLElement) renderMarkdownPreview(h.getText(), el);
      }
    }, 80);
  }

  private updatePaneHeaderLabels(): void {
    for (const side of ["left", "right"] as const) {
      const paneEl = this.panesContainer.querySelector(`[data-pane='${side}']`);
      if (!paneEl) continue;
      const editBtn = paneEl.querySelector("[data-role='mode-edit']");
      const mdBtn = paneEl.querySelector("[data-role='mode-md']");
      if (editBtn) editBtn.textContent = this.i18n.t("pane.mode.edit");
      if (mdBtn) mdBtn.textContent = this.i18n.t("pane.mode.md");
    }
  }

  private buildPane(side: "left" | "right"): HTMLElement {
    const tabId = side === "left" ? this.leftTabId : this.rightTabId;
    const mode = side === "left" ? this.leftMode : this.rightMode;
    const tab = tabId ? this.tabs.getTabs().find((t) => t.id === tabId) ?? null : null;
    const history = tab ? this.getHistory(tab.id) : null;

    const pane = document.createElement("section");
    pane.className = "pane";
    pane.dataset.pane = side;

    const head = document.createElement("div");
    head.className = "pane-head";
    const fname = document.createElement("span");
    fname.className = "pane-filename";
    fname.textContent = tab ? formatTabTitle(tab) : "";
    const spacer = document.createElement("span");
    spacer.className = "spacer";

    const seg = document.createElement("div");
    seg.className = "seg";
    const editBtn = document.createElement("button");
    editBtn.dataset.role = "mode-edit";
    editBtn.textContent = this.i18n.t("pane.mode.edit");
    editBtn.className = mode === "edit" ? "active" : "";
    editBtn.addEventListener("click", () => {
      if (side === "left") this.leftMode = "edit";
      else this.rightMode = "edit";
      this.activeSide = side;
      this.renderAll();
    });

    const mdBtn = document.createElement("button");
    mdBtn.dataset.role = "mode-md";
    mdBtn.textContent = this.i18n.t("pane.mode.md");
    mdBtn.className = mode === "md" ? "active" : "";
    mdBtn.addEventListener("click", () => {
      if (side === "left") this.leftMode = "md";
      else this.rightMode = "md";
      this.activeSide = side;
      this.renderAll();
    });
    seg.append(editBtn, mdBtn);
    head.append(fname, spacer, seg);

    if (side === "right") {
      const closeSplit = document.createElement("button");
      closeSplit.className = "icon-close";
      closeSplit.textContent = "×";
      closeSplit.addEventListener("click", () => {
        this.split = false;
        this.activeSide = "left";
        this.renderAll();
      });
      head.appendChild(closeSplit);
    }

    pane.appendChild(head);

    if (mode === "md") {
      const mdScroll = document.createElement("div");
      mdScroll.className = "md-scroll";
      renderMarkdownPreview(history?.getText() ?? "", mdScroll);
      pane.appendChild(mdScroll);
      return pane;
    }

    if (!tab || !history) {
      return pane;
    }

    const view = new EditorView({
      onCommit: (input) => {
        const res = history.commit({ ...input, timestamp: Date.now() });
        this.tabs.syncDirty(tab.id, res.isDirty);
        if (res.degraded) this.degradedTabs.add(tab.id);
        this.syncTabViews(tab.id, res.text, undefined, undefined, view);
        this.scheduleMdSync(tab.id);
        this.renderChrome();
      },
      onCursorChange: ({ line, col, chars }) => {
        this.activeSide = side;
        this.statusPosEl.textContent = `Ln ${line}, Col ${col} · ${chars}`;
      },
      onPasteRejected: () => this.showNotice("error.pasteTooLarge"),
      onUndo: () => this.performUndo(),
      onRedo: () => this.performRedo(),
      getEncodeOptions: () => ({ hasBom: tab.hasBom, lineEnding: tab.lineEnding }),
    });
    view.applyValue(history.getText());
    this.paneViews.set(side, { tabId: tab.id, view });
    pane.appendChild(view.element);
    return pane;
  }

  private renderPanes(): void {
    this.panesContainer.replaceChildren();
    this.paneViews.clear();
    const left = this.buildPane("left");
    if (!this.split) {
      left.style.flex = "1";
      this.panesContainer.appendChild(left);
      return;
    }
    left.style.flex = `0 0 ${this.splitRatio}%`;
    const splitter = document.createElement("div");
    splitter.className = "splitter";
    const right = this.buildPane("right");
    right.style.flex = "1";

    splitter.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const rect = this.panesContainer.getBoundingClientRect();
      const onMove = (moveEvent: MouseEvent): void => {
        const pct = ((moveEvent.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        this.splitRatio = Math.max(25, Math.min(75, pct));
        left.style.flex = `0 0 ${this.splitRatio}%`;
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    this.panesContainer.append(left, splitter, right);
  }

  private renderTabs(): void {
    this.tabBar.replaceChildren();
    const activeId = this.getActiveTabId();
    for (const tab of this.tabs.getTabs()) {
      const wrap = document.createElement("div");
      wrap.className = "tab" + (tab.id === activeId ? " active" : "");
      wrap.setAttribute("role", "tab");
      wrap.setAttribute("aria-selected", String(tab.id === activeId));

      const selectBtn = document.createElement("button");
      selectBtn.className = "tab-select";
      selectBtn.textContent = formatTabTitle(tab);
      selectBtn.addEventListener("click", () => {
        if (this.split && this.activeSide === "right") this.rightTabId = tab.id;
        else this.leftTabId = tab.id;
        this.tabs.setActiveTab(tab.id);
        this.renderAll();
      });

      const close = document.createElement("button");
      close.className = "tab-close";
      close.textContent = "×";
      close.addEventListener("click", () => {
        void this.closeTabById(tab.id);
      });

      wrap.append(selectBtn, close);
      this.tabBar.appendChild(wrap);
    }
  }

  private renderChrome(): void {
    const tab = this.getActiveTab();
    this.titleFileEl.textContent = tab ? formatTabTitle(tab) : "";
    this.menuBar.render({ split: this.split, theme: this.theme });
    this.renderTabs();

    for (const side of ["left", "right"] as const) {
      const tabId = side === "left" ? this.leftTabId : this.rightTabId;
      const paneTab = tabId ? this.tabs.getTabs().find((t) => t.id === tabId) : null;
      const fname = this.panesContainer.querySelector(`[data-pane='${side}'] .pane-filename`);
      if (fname) fname.textContent = paneTab ? formatTabTitle(paneTab) : "";
    }

    this.statusEncEl.textContent = this.i18n.t("status.encoding");
    this.statusEolEl.textContent = tab
      ? this.i18n.t(tab.lineEnding === "CRLF" ? "status.crlf" : "status.lf")
      : "";
    this.statusLimitEl.textContent = this.i18n.t("status.limit");
    this.statusHistoryBtn.textContent = this.i18n.t("menu.view.history");
    this.statusHistoryBtn.classList.toggle("on", this.historyOpen);
    this.statusTermBtn.textContent = this.i18n.t("menu.view.terminal");
    this.statusTermBtn.classList.toggle("on", this.terminalOpen);

    const history = tab ? this.getHistory(tab.id) : null;
    this.historyPanel.render({
      open: this.historyOpen,
      entries: history ? history.listBranches(tab?.title) : [],
      leafCount: history?.getLeafCount() ?? 0,
      diffBytes: history?.getTotalDiffBytes() ?? 0,
      degraded: tab ? this.degradedTabs.has(tab.id) : false,
    });
  }

  private renderAll(): void {
    this.renderPanes();
    this.renderChrome();
  }
}

const appRoot = document.getElementById("app");
if (appRoot) {
  new Saku2App(appRoot);
}
