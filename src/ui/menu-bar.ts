import type { I18nStore, MessageKey } from "../i18n/i18n.ts";
import type { ThemeMode } from "./settings-store.ts";

export interface MenuBarActions {
  readonly onNew: () => void;
  readonly onOpen: () => void;
  readonly onSave: () => void;
  readonly onSaveAs: () => void;
  readonly onCloseTab: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onToggleSplit: () => void;
  readonly onToggleTheme: () => void;
  readonly onToggleLocale: () => void;
  readonly onToggleHistory: () => void;
  readonly onToggleTerminal: () => void;
}

interface DropdownDef {
  readonly labelKey: MessageKey;
  readonly items: ReadonlyArray<{ readonly labelKey: MessageKey; readonly action: () => void }>;
}

export class MenuBar {
  readonly element: HTMLDivElement;
  private readonly i18n: I18nStore;
  private readonly splitBtn: HTMLButtonElement;
  private readonly themeBtn: HTMLButtonElement;
  private readonly langBtn: HTMLButtonElement;
  private readonly onDocClick: () => void;
  private readonly onDocKeyDown: (e: KeyboardEvent) => void;
  private readonly dropdowns: Array<{
    readonly trigger: HTMLButtonElement;
    readonly panel: HTMLDivElement;
    readonly def: DropdownDef;
    readonly itemButtons: HTMLButtonElement[];
  }> = [];

  constructor(i18n: I18nStore, actions: MenuBarActions) {
    this.i18n = i18n;
    this.element = document.createElement("div");
    this.element.className = "menubar";

    const defs: DropdownDef[] = [
      {
        labelKey: "menu.file",
        items: [
          { labelKey: "menu.file.new", action: actions.onNew },
          { labelKey: "menu.file.open", action: actions.onOpen },
          { labelKey: "menu.file.save", action: actions.onSave },
          { labelKey: "menu.file.saveAs", action: actions.onSaveAs },
          { labelKey: "menu.file.closeTab", action: actions.onCloseTab },
        ],
      },
      {
        labelKey: "menu.edit",
        items: [
          { labelKey: "menu.edit.undo", action: actions.onUndo },
          { labelKey: "menu.edit.redo", action: actions.onRedo },
        ],
      },
      {
        labelKey: "menu.view",
        items: [
          { labelKey: "menu.view.history", action: actions.onToggleHistory },
          { labelKey: "menu.view.terminal", action: actions.onToggleTerminal },
        ],
      },
    ];

    for (const def of defs) {
      const group = document.createElement("div");
      group.className = "menu-group";
      const trigger = document.createElement("button");
      trigger.className = "menu-trigger";
      const panel = document.createElement("div");
      panel.className = "menu-dropdown hidden";
      const itemButtons: HTMLButtonElement[] = [];

      for (const item of def.items) {
        const btn = document.createElement("button");
        btn.className = "menu-option";
        btn.addEventListener("click", () => {
          this.closeAll();
          item.action();
        });
        panel.appendChild(btn);
        itemButtons.push(btn);
      }

      trigger.addEventListener("click", (e) => {
        e.stopPropagation();
        const wasHidden = panel.classList.contains("hidden");
        this.closeAll();
        if (wasHidden) panel.classList.remove("hidden");
      });

      group.append(trigger, panel);
      this.element.appendChild(group);
      this.dropdowns.push({ trigger, panel, def, itemButtons });
    }

    const spacer = document.createElement("span");
    spacer.className = "spacer";

    this.splitBtn = document.createElement("button");
    this.splitBtn.className = "mini-btn";
    this.splitBtn.addEventListener("click", actions.onToggleSplit);

    this.themeBtn = document.createElement("button");
    this.themeBtn.className = "mini-btn";
    this.themeBtn.addEventListener("click", actions.onToggleTheme);

    this.langBtn = document.createElement("button");
    this.langBtn.className = "mini-btn";
    this.langBtn.addEventListener("click", actions.onToggleLocale);

    this.element.append(spacer, this.splitBtn, this.themeBtn, this.langBtn);
    this.onDocClick = () => this.closeAll();
    this.onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.closeAll();
    };
    document.addEventListener("click", this.onDocClick);
    document.addEventListener("keydown", this.onDocKeyDown);
  }

  private closeAll(): void {
    for (const d of this.dropdowns) {
      d.panel.classList.add("hidden");
    }
  }

  render(options: { readonly split: boolean; readonly theme: ThemeMode }): void {
    for (const d of this.dropdowns) {
      d.trigger.textContent = this.i18n.t(d.def.labelKey);
      for (let i = 0; i < d.def.items.length; i++) {
        d.itemButtons[i].textContent = this.i18n.t(d.def.items[i].labelKey);
      }
    }
    this.splitBtn.textContent = this.i18n.t(
      options.split ? "menu.view.splitOn" : "menu.view.splitOff",
    );
    this.splitBtn.classList.toggle("on", options.split);
    this.themeBtn.textContent = this.i18n.t(
      options.theme === "light" ? "menu.view.themeDark" : "menu.view.themeLight",
    );
    this.langBtn.textContent = this.i18n.t("menu.lang.toggle");
  }

  dispose(): void {
    document.removeEventListener("click", this.onDocClick);
    document.removeEventListener("keydown", this.onDocKeyDown);
  }
}
