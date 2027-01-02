import type { I18nStore } from "../i18n/i18n.ts";
import {
  FONT_FAMILY_OPTIONS,
  FONT_SIZE_OPTIONS,
} from "./settings-store.ts";
import type { EditorSettings, FontFamilyId, ThemeMode } from "./settings-store.ts";

export interface SettingsDialogCallbacks {
  readonly onSetTheme: (theme: ThemeMode) => void;
  readonly onToggleLocale: () => void;
  readonly onUpdateEditorSettings: (patch: Partial<EditorSettings>) => void;
}

const SHORTCUT_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["Ctrl+N", "新規タブ", "New tab"],
  ["Ctrl+O", "ファイルを開く", "Open file"],
  ["Ctrl+S / Ctrl+Shift+S", "保存 / 名前を付けて保存", "Save / Save as"],
  ["Ctrl+W", "タブを閉じる", "Close tab"],
  ["Ctrl+F / Ctrl+H", "検索 / 置換", "Find / Replace"],
  ["Ctrl+G", "行へ移動", "Go to line"],
  ["Tab / Shift+Tab", "インデント / 逆インデント", "Indent / Outdent"],
  ["Alt+↑ / Alt+↓", "行を上下へ移動", "Move line up / down"],
  ["Ctrl+Shift+D", "行を複製", "Duplicate line"],
  ["Alt+ドラッグ / Shift+Alt+矢印", "矩形選択（Ctrl+C/X/V・Delete）", "Rect select (Ctrl+C/X/V, Delete)"],
  ["Ctrl+Shift+K", "行を削除", "Delete line"],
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
  private readonly tabWidthLabelEl: HTMLDivElement;
  private readonly tabWidth2Btn: HTMLButtonElement;
  private readonly tabWidth4Btn: HTMLButtonElement;
  private readonly tabModeLabelEl: HTMLDivElement;
  private readonly tabModeTabBtn: HTMLButtonElement;
  private readonly tabModeSpacesBtn: HTMLButtonElement;
  private readonly whitespaceLabelEl: HTMLDivElement;
  private readonly whitespaceOffBtn: HTMLButtonElement;
  private readonly whitespaceOnBtn: HTMLButtonElement;
  private readonly fontSizeLabelEl: HTMLDivElement;
  private readonly fontSizeSelect: HTMLSelectElement;
  private readonly fontFamilyLabelEl: HTMLDivElement;
  private readonly fontFamilySelect: HTMLSelectElement;
  private readonly shortcutsLabelEl: HTMLDivElement;
  private readonly shortcutsListEl: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly i18n: I18nStore;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private open = false;
  private currentTheme: ThemeMode = "light";
  private currentEditorSettings: EditorSettings = {
    tabWidth: 2,
    insertSpaces: false,
    showWhitespace: false,
    fontSize: 13,
    fontFamily: "cascadia",
  };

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

    // タブ幅（2 / 4）
    const tabWidthRow = document.createElement("div");
    tabWidthRow.className = "settings-row";
    this.tabWidthLabelEl = document.createElement("div");
    this.tabWidthLabelEl.className = "settings-label";
    const tabWidthBtns = document.createElement("div");
    tabWidthBtns.className = "seg";
    this.tabWidth2Btn = document.createElement("button");
    this.tabWidth2Btn.textContent = "2";
    this.tabWidth2Btn.addEventListener("click", () =>
      callbacks.onUpdateEditorSettings({ tabWidth: 2 }),
    );
    this.tabWidth4Btn = document.createElement("button");
    this.tabWidth4Btn.textContent = "4";
    this.tabWidth4Btn.addEventListener("click", () =>
      callbacks.onUpdateEditorSettings({ tabWidth: 4 }),
    );
    tabWidthBtns.append(this.tabWidth2Btn, this.tabWidth4Btn);
    tabWidthRow.append(this.tabWidthLabelEl, tabWidthBtns);

    // Tab キー入力（タブ / スペース）
    const tabModeRow = document.createElement("div");
    tabModeRow.className = "settings-row";
    this.tabModeLabelEl = document.createElement("div");
    this.tabModeLabelEl.className = "settings-label";
    const tabModeBtns = document.createElement("div");
    tabModeBtns.className = "seg";
    this.tabModeTabBtn = document.createElement("button");
    this.tabModeTabBtn.addEventListener("click", () =>
      callbacks.onUpdateEditorSettings({ insertSpaces: false }),
    );
    this.tabModeSpacesBtn = document.createElement("button");
    this.tabModeSpacesBtn.addEventListener("click", () =>
      callbacks.onUpdateEditorSettings({ insertSpaces: true }),
    );
    tabModeBtns.append(this.tabModeTabBtn, this.tabModeSpacesBtn);
    tabModeRow.append(this.tabModeLabelEl, tabModeBtns);

    // スペース・タブ可視化（OFF / ON）
    const whitespaceRow = document.createElement("div");
    whitespaceRow.className = "settings-row";
    this.whitespaceLabelEl = document.createElement("div");
    this.whitespaceLabelEl.className = "settings-label";
    const whitespaceBtns = document.createElement("div");
    whitespaceBtns.className = "seg";
    this.whitespaceOffBtn = document.createElement("button");
    this.whitespaceOffBtn.addEventListener("click", () =>
      callbacks.onUpdateEditorSettings({ showWhitespace: false }),
    );
    this.whitespaceOnBtn = document.createElement("button");
    this.whitespaceOnBtn.addEventListener("click", () =>
      callbacks.onUpdateEditorSettings({ showWhitespace: true }),
    );
    whitespaceBtns.append(this.whitespaceOffBtn, this.whitespaceOnBtn);
    whitespaceRow.append(this.whitespaceLabelEl, whitespaceBtns);

    // 文字サイズ
    const fontSizeRow = document.createElement("div");
    fontSizeRow.className = "settings-row";
    this.fontSizeLabelEl = document.createElement("div");
    this.fontSizeLabelEl.className = "settings-label";
    this.fontSizeSelect = document.createElement("select");
    this.fontSizeSelect.className = "settings-select";
    for (const size of FONT_SIZE_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = String(size);
      opt.textContent = `${size} px`;
      this.fontSizeSelect.appendChild(opt);
    }
    this.fontSizeSelect.addEventListener("change", () => {
      callbacks.onUpdateEditorSettings({ fontSize: Number(this.fontSizeSelect.value) });
    });
    fontSizeRow.append(this.fontSizeLabelEl, this.fontSizeSelect);

    // フォント
    const fontFamilyRow = document.createElement("div");
    fontFamilyRow.className = "settings-row";
    this.fontFamilyLabelEl = document.createElement("div");
    this.fontFamilyLabelEl.className = "settings-label";
    this.fontFamilySelect = document.createElement("select");
    this.fontFamilySelect.className = "settings-select";
    for (const option of FONT_FAMILY_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = option.id;
      opt.textContent = option.label;
      this.fontFamilySelect.appendChild(opt);
    }
    this.fontFamilySelect.addEventListener("change", () => {
      callbacks.onUpdateEditorSettings({
        fontFamily: this.fontFamilySelect.value as FontFamilyId,
      });
    });
    fontFamilyRow.append(this.fontFamilyLabelEl, this.fontFamilySelect);

    // ショートカット一覧（読み取り専用）
    const scSection = document.createElement("div");
    scSection.className = "settings-section";
    this.shortcutsLabelEl = document.createElement("div");
    this.shortcutsLabelEl.className = "settings-label";
    this.shortcutsListEl = document.createElement("div");
    this.shortcutsListEl.className = "shortcut-list";
    scSection.append(this.shortcutsLabelEl, this.shortcutsListEl);

    body.append(
      themeRow,
      langRow,
      tabWidthRow,
      tabModeRow,
      whitespaceRow,
      fontSizeRow,
      fontFamilyRow,
      scSection,
    );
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

  show(theme: ThemeMode, editorSettings: EditorSettings): void {
    this.currentTheme = theme;
    this.currentEditorSettings = editorSettings;
    this.open = true;
    this.element.classList.remove("hidden");
    this.render(theme, editorSettings);
  }

  hide(): void {
    this.open = false;
    this.element.classList.add("hidden");
  }

  toggle(theme: ThemeMode, editorSettings: EditorSettings): void {
    if (this.open) this.hide();
    else this.show(theme, editorSettings);
  }

  render(
    theme: ThemeMode = this.currentTheme,
    editorSettings: EditorSettings = this.currentEditorSettings,
  ): void {
    this.currentTheme = theme;
    this.currentEditorSettings = editorSettings;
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

    this.tabWidthLabelEl.textContent = this.i18n.t("settings.tabWidth");
    this.tabWidth2Btn.classList.toggle("active", editorSettings.tabWidth === 2);
    this.tabWidth4Btn.classList.toggle("active", editorSettings.tabWidth === 4);

    this.tabModeLabelEl.textContent = this.i18n.t("settings.tabMode");
    this.tabModeTabBtn.textContent = this.i18n.t("settings.tabModeTab");
    this.tabModeSpacesBtn.textContent = this.i18n.t("settings.tabModeSpaces");
    this.tabModeTabBtn.classList.toggle("active", !editorSettings.insertSpaces);
    this.tabModeSpacesBtn.classList.toggle("active", editorSettings.insertSpaces);

    this.whitespaceLabelEl.textContent = this.i18n.t("settings.whitespace");
    this.whitespaceOffBtn.textContent = this.i18n.t("settings.off");
    this.whitespaceOnBtn.textContent = this.i18n.t("settings.on");
    this.whitespaceOffBtn.classList.toggle("active", !editorSettings.showWhitespace);
    this.whitespaceOnBtn.classList.toggle("active", editorSettings.showWhitespace);

    this.fontSizeLabelEl.textContent = this.i18n.t("settings.fontSize");
    this.fontSizeSelect.value = String(editorSettings.fontSize);
    this.fontFamilyLabelEl.textContent = this.i18n.t("settings.fontFamily");
    this.fontFamilySelect.value = editorSettings.fontFamily;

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
