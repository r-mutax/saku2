export interface ShortcutHandlers {
  readonly onNew: () => void;
  readonly onOpen: () => void;
  readonly onSave: () => void;
  readonly onSaveAs: () => void;
  readonly onCloseTab: () => void;
  readonly onFind: () => void;
  readonly onReplace: () => void;
  readonly onGoToLine: () => void;
  readonly onToggleHistory: () => void;
  readonly onToggleTerminal: () => void;
  readonly onToggleSplit: () => void;
  readonly onToggleMarkdownMode: () => void;
  readonly onToggleSettings: () => void;
}

/**
 * グローバルショートカット。
 * `Ctrl+Z` / `Ctrl+Y` / `Ctrl+B` / `Ctrl+I` は二重発火と端末乗っ取りを防ぐため `EditorView` 側のみで処理する。
 */
export function attachShortcuts(handlers: ShortcutHandlers): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.altKey) return;
    const key = event.key.toLowerCase();

    if (key === "n" && !event.shiftKey) {
      event.preventDefault();
      handlers.onNew();
    } else if (key === "o" && !event.shiftKey) {
      event.preventDefault();
      handlers.onOpen();
    } else if (key === "s") {
      event.preventDefault();
      if (event.shiftKey) handlers.onSaveAs();
      else handlers.onSave();
    } else if (key === "w" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onCloseTab();
    } else if (key === "f" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onFind();
    } else if (key === "h" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onReplace();
    } else if (key === "g" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      handlers.onGoToLine();
    } else if (key === "h" && event.shiftKey) {
      event.preventDefault();
      handlers.onToggleHistory();
    } else if (key === "j" && !event.shiftKey) {
      event.preventDefault();
      handlers.onToggleTerminal();
    } else if (key === "\\" && !event.shiftKey) {
      event.preventDefault();
      handlers.onToggleSplit();
    } else if (key === "m" && event.shiftKey) {
      event.preventDefault();
      handlers.onToggleMarkdownMode();
    } else if (key === "," && !event.shiftKey) {
      event.preventDefault();
      handlers.onToggleSettings();
    }
  };

  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
  };
}
