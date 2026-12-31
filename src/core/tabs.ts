import type { LineEnding } from "./document.ts";

export const MAX_TABS = 16;

export interface EditorTab {
  readonly id: string;
  title: string;
  fileId: string | null;
  hasBom: boolean;
  lineEnding: LineEnding;
  savedLineEnding: LineEnding;
  dirty: boolean;
}

export type OpenTabResult =
  | { readonly ok: true; readonly tab: EditorTab }
  | { readonly ok: false; readonly reason: "max_tabs_reached" };

export interface CloseTabResult {
  readonly closed: boolean;
  readonly needsConfirm: boolean;
  readonly nextActiveTabId: string | null;
}

export function formatTabTitle(tab: Pick<EditorTab, "title" | "dirty">): string {
  return tab.dirty ? `${tab.title} *` : tab.title;
}

export class TabManager {
  private tabs: EditorTab[] = [];
  private activeTabId: string | null = null;
  private nextSeq = 1;
  private readonly maxTabs: number;

  constructor(maxTabs = MAX_TABS) {
    this.maxTabs = maxTabs;
  }

  getTabs(): readonly EditorTab[] {
    return this.tabs.slice();
  }

  getActiveTab(): EditorTab | null {
    return this.tabs.find((t) => t.id === this.activeTabId) ?? null;
  }

  getActiveTabId(): string | null {
    return this.activeTabId;
  }

  openTab(input: {
    readonly title: string;
    readonly fileId?: string | null;
    readonly hasBom?: boolean;
    readonly lineEnding?: LineEnding;
  }): OpenTabResult {
    const normalizedFileId =
      input.fileId && input.fileId.length > 0 ? input.fileId : null;
    if (normalizedFileId) {
      const existing = this.tabs.find((t) => t.fileId === normalizedFileId);
      if (existing) {
        this.activeTabId = existing.id;
        return { ok: true, tab: existing };
      }
    }
    if (this.tabs.length >= this.maxTabs) {
      return { ok: false, reason: "max_tabs_reached" };
    }
    const eol = input.lineEnding ?? "LF";
    const tab: EditorTab = {
      id: `tab-${this.nextSeq++}`,
      title: input.title,
      fileId: normalizedFileId,
      hasBom: input.hasBom ?? false,
      lineEnding: eol,
      savedLineEnding: eol,
      dirty: false,
    };
    this.tabs.push(tab);
    this.activeTabId = tab.id;
    return { ok: true, tab };
  }

  setActiveTab(tabId: string): boolean {
    if (!this.tabs.some((t) => t.id === tabId)) return false;
    this.activeTabId = tabId;
    return true;
  }

  syncDirty(tabId: string, historyDirty: boolean): boolean {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return false;
    tab.dirty = historyDirty || tab.lineEnding !== tab.savedLineEnding;
    return tab.dirty;
  }

  setDirty(tabId: string, dirty: boolean): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (tab) tab.dirty = dirty;
  }

  markSaved(tabId: string): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.savedLineEnding = tab.lineEnding;
    tab.dirty = false;
  }

  setFileBinding(tabId: string, fileId: string, title: string): boolean {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab || fileId.length === 0) return false;
    const conflict = this.tabs.some((t) => t.id !== tabId && t.fileId === fileId);
    if (conflict) return false;
    tab.fileId = fileId;
    tab.title = title;
    return true;
  }

  setLineEnding(tabId: string, lineEnding: LineEnding, historyDirty = false): void {
    const tab = this.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    tab.lineEnding = lineEnding;
    tab.dirty = historyDirty || tab.lineEnding !== tab.savedLineEnding;
  }

  hasDirtyTabs(): boolean {
    return this.tabs.some((t) => t.dirty);
  }

  closeTab(tabId: string, force = false): CloseTabResult {
    const idx = this.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) {
      return { closed: false, needsConfirm: false, nextActiveTabId: this.activeTabId };
    }
    const tab = this.tabs[idx];
    if (tab.dirty && !force) {
      return { closed: false, needsConfirm: true, nextActiveTabId: this.activeTabId };
    }
    this.tabs.splice(idx, 1);
    if (this.activeTabId === tabId) {
      const next = this.tabs[Math.min(idx, this.tabs.length - 1)] ?? null;
      this.activeTabId = next ? next.id : null;
    }
    return { closed: true, needsConfirm: false, nextActiveTabId: this.activeTabId };
  }
}
