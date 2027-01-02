import type { I18nStore, MessageKey } from "../i18n/i18n.ts";

export interface MenuBarActions {
  readonly onNew: () => void;
  readonly onOpen: () => void;
  readonly onOpenFolder: () => void;
  readonly onSave: () => void;
  readonly onSaveAs: () => void;
  readonly onCloseTab: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onFind: () => void;
  readonly onReplace: () => void;
  readonly onGoToLine: () => void;
  readonly onTrimTrailing: () => void;
  readonly onToggleSplit: () => void;
  readonly onToggleFolderTree: () => void;
  readonly onToggleHistory: () => void;
  readonly onToggleOutline: () => void;
  readonly onToggleTerminal: () => void;
  readonly onOpenSettings: () => void;
}

interface DropdownDef {
  readonly labelKey: MessageKey;
  readonly items: ReadonlyArray<{ readonly labelKey: MessageKey; readonly action: () => void }>;
}

export class MenuBar {
  readonly element: HTMLDivElement;
  private readonly i18n: I18nStore;
  private readonly splitBtn: HTMLButtonElement;
  private readonly settingsBtn: HTMLButtonElement;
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
          { labelKey: "menu.file.openFolder", action: actions.onOpenFolder },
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
          { labelKey: "menu.edit.find", action: actions.onFind },
          { labelKey: "menu.edit.replace", action: actions.onReplace },
          { labelKey: "menu.edit.goToLine", action: actions.onGoToLine },
          { labelKey: "menu.edit.trimTrailing", action: actions.onTrimTrailing },
        ],
      },
      {
        labelKey: "menu.view",
        items: [
          { labelKey: "menu.view.folderTree", action: actions.onToggleFolderTree },
          { labelKey: "menu.view.history", action: actions.onToggleHistory },
          { labelKey: "menu.view.outline", action: actions.onToggleOutline },
          { labelKey: "menu.view.terminal", action: actions.onToggleTerminal },
          { labelKey: "menu.view.settingsItem", action: actions.onOpenSettings },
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
    this.splitBtn.title = "Ctrl+\\";
    this.splitBtn.addEventListener("click", actions.onToggleSplit);

    this.settingsBtn = document.createElement("button");
    this.settingsBtn.className = "mini-btn";
    this.settingsBtn.title = "Ctrl+,";
    this.settingsBtn.addEventListener("click", actions.onOpenSettings);

    this.element.append(spacer, this.splitBtn, this.settingsBtn);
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

  render(options: { readonly split: boolean }): void {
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
    this.settingsBtn.textContent = this.i18n.t("menu.view.settings");
  }

  dispose(): void {
    document.removeEventListener("click", this.onDocClick);
    document.removeEventListener("keydown", this.onDocKeyDown);
  }
}
