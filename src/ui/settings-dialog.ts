import type { I18nStore } from "../i18n/i18n.ts";
import type { ThemeMode } from "./settings-store.ts";

export interface SettingsDialogCallbacks {
  readonly onSetTheme: (theme: ThemeMode) => void;
  readonly onToggleLocale: () => void;
}

const SHORTCUT_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["Ctrl+N", "新規タブ", "New tab"],
  ["Ctrl+O", "ファイルを開く", "Open file"],
  ["Ctrl+S / Ctrl+Shift+S", "保存 / 名前を付けて保存", "Save / Save as"],
  ["Ctrl+W", "タブを閉じる", "Close tab"],
  ["Ctrl+Z / Ctrl+Y", "元に戻す / やり直し", "Undo / Redo"],
  ["Ctrl+Shift+H", "ブランチ履歴パネル", "Branch history panel"],
  ["Ctrl+J", "ターミナル開閉", "Toggle terminal"],
  ["Ctrl+\\", "左右 2 分割切替", "Toggle split view"],
  ["Ctrl+Shift+M", "編集 / MD プレビュー切替", "Toggle Edit / MD preview"],
  ["Ctrl+B / Ctrl+I", "太字 / 斜体（.md 編集時）", "Bold / Italic (.md only)"],
  ["Ctrl+,", "設定を開く / 閉じる", "Toggle settings"],
];

export class SettingsDialog {
  readonly element: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly themeLabelEl: HTMLDivElement;
  private readonly lightBtn: HTMLButtonElement;
  private readonly darkBtn: HTMLButtonElement;
  private readonly langLabelEl: HTMLDivElement;
  private readonly langBtn: HTMLButtonElement;
  private readonly shortcutsLabelEl: HTMLDivElement;
  private readonly shortcutsListEl: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly i18n: I18nStore;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private open = false;
  private currentTheme: ThemeMode = "light";

  constructor(i18n: I18nStore, callbacks: SettingsDialogCallbacks) {
    this.i18n = i18n;
    this.element = document.createElement("div");
    this.element.className = "modal-backdrop hidden";

    const card = document.createElement("div");
    card.className = "modal-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const head = document.createElement("div");
    head.className = "modal-head";
    this.titleEl = document.createElement("h2");
    this.closeBtn = document.createElement("button");
    this.closeBtn.className = "icon-close";
    this.closeBtn.textContent = "×";
    this.closeBtn.addEventListener("click", () => this.hide());
    head.append(this.titleEl, this.closeBtn);

    const body = document.createElement("div");
    body.className = "modal-body";

    // 配色（ライト / ダーク）
    const themeRow = document.createElement("div");
    themeRow.className = "settings-row";
    this.themeLabelEl = document.createElement("div");
    this.themeLabelEl.className = "settings-label";
    const themeBtns = document.createElement("div");
    themeBtns.className = "seg";
    this.lightBtn = document.createElement("button");
    this.lightBtn.addEventListener("click", () => callbacks.onSetTheme("light"));
    this.darkBtn = document.createElement("button");
    this.darkBtn.addEventListener("click", () => callbacks.onSetTheme("dark"));
    themeBtns.append(this.lightBtn, this.darkBtn);
    themeRow.append(this.themeLabelEl, themeBtns);

    // 言語（JA / EN）
    const langRow = document.createElement("div");
    langRow.className = "settings-row";
    this.langLabelEl = document.createElement("div");
    this.langLabelEl.className = "settings-label";
    this.langBtn = document.createElement("button");
    this.langBtn.className = "mini-btn";
    this.langBtn.addEventListener("click", () => callbacks.onToggleLocale());
    langRow.append(this.langLabelEl, this.langBtn);

    // ショートカット一覧（読み取り専用）
    const scSection = document.createElement("div");
    scSection.className = "settings-section";
    this.shortcutsLabelEl = document.createElement("div");
    this.shortcutsLabelEl.className = "settings-label";
    this.shortcutsListEl = document.createElement("div");
    this.shortcutsListEl.className = "shortcut-list";
    scSection.append(this.shortcutsLabelEl, this.shortcutsListEl);

    body.append(themeRow, langRow, scSection);
    card.append(head, body);
    this.element.appendChild(card);

    this.element.addEventListener("click", (e) => {
      if (e.target === this.element) this.hide();
    });

    this.onKeyDown = (e: KeyboardEvent) => {
      if (this.open && e.key === "Escape") {
        e.preventDefault();
        this.hide();
      }
    };
    window.addEventListener("keydown", this.onKeyDown);
  }

  isOpen(): boolean {
    return this.open;
  }

  show(theme: ThemeMode): void {
    this.currentTheme = theme;
    this.open = true;
    this.element.classList.remove("hidden");
    this.render(theme);
  }

  hide(): void {
    this.open = false;
    this.element.classList.add("hidden");
  }

  toggle(theme: ThemeMode): void {
    if (this.open) this.hide();
    else this.show(theme);
  }

  render(theme: ThemeMode = this.currentTheme): void {
    this.currentTheme = theme;
    const isJa = this.i18n.getLocale() === "ja";
    this.titleEl.textContent = this.i18n.t("settings.title");
    this.closeBtn.setAttribute("aria-label", this.i18n.t("settings.close"));
    this.themeLabelEl.textContent = this.i18n.t("settings.theme");
    this.lightBtn.textContent = this.i18n.t("menu.view.themeLight");
    this.darkBtn.textContent = this.i18n.t("menu.view.themeDark");
    this.lightBtn.classList.toggle("active", theme === "light");
    this.darkBtn.classList.toggle("active", theme === "dark");
    this.langLabelEl.textContent = this.i18n.t("settings.language");
    this.langBtn.textContent = isJa ? "日本語 → English" : "English → 日本語";
    this.shortcutsLabelEl.textContent = this.i18n.t("settings.shortcuts");

    this.shortcutsListEl.replaceChildren();
    for (const [keys, jaDesc, enDesc] of SHORTCUT_ROWS) {
      const row = document.createElement("div");
      row.className = "shortcut-row";
      const k = document.createElement("kbd");
      k.textContent = keys;
      const d = document.createElement("span");
      d.textContent = isJa ? jaDesc : enDesc;
      row.append(k, d);
      this.shortcutsListEl.appendChild(row);
    }
  }

  dispose(): void {
    window.removeEventListener("keydown", this.onKeyDown);
  }
}
