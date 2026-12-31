export interface ShortcutHandlers {
  readonly onNew: () => void;
  readonly onOpen: () => void;
  readonly onSave: () => void;
  readonly onSaveAs: () => void;
  readonly onToggleHistory: () => void;
  readonly onToggleTerminal: () => void;
  readonly onToggleSplit: () => void;
}

/**
 * グローバルショートカット。
 * `Ctrl+Z` / `Ctrl+Y` は二重発火と端末入力欄乗っ取りを防ぐため、
 * `EditorView` 側のみで処理する。
 */
export function attachShortcuts(handlers: ShortcutHandlers): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.altKey) return;
    const key = event.key.toLowerCase();

    if (key === "n") {
      event.preventDefault();
      handlers.onNew();
    } else if (key === "o") {
      event.preventDefault();
      handlers.onOpen();
    } else if (key === "s") {
      event.preventDefault();
      if (event.shiftKey) handlers.onSaveAs();
      else handlers.onSave();
    } else if (key === "h" && event.shiftKey) {
      event.preventDefault();
      handlers.onToggleHistory();
    } else if (key === "j") {
      event.preventDefault();
      handlers.onToggleTerminal();
    } else if (key === "\\") {
      event.preventDefault();
      handlers.onToggleSplit();
    }
  };

  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    window.removeEventListener("keydown", onKeyDown, true);
  };
}
