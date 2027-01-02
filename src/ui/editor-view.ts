import { wouldExceedEncodedLimit } from "../core/document.ts";
import type { LineEnding } from "../core/document.ts";
import { applyAutoIndentEnter, applyIndent, applyOutdent } from "../core/editor-indent.ts";
import type { TabWidth } from "../core/editor-indent.ts";
import { deleteLines, duplicateLines, moveLines } from "../core/editor-lines.ts";
import type { FindMatch } from "../core/find-replace.ts";
import { toggleMarkdownWrap } from "../core/markdown-edit.ts";
import {
  MAX_RECT_COL,
  copyRect,
  deleteRect,
  extendRectSelection,
  getRectLineSpans,
  offsetToRectPoint,
  pasteRect,
  rectPointToOffset,
  splitLineSlices,
} from "../core/rect-selection.ts";
import type { RectLineSpan, RectPoint, RectSelection } from "../core/rect-selection.ts";
import { tokenize } from "../core/syntax/tokenizer.ts";
import { MAX_LINE_CHARS, MAX_TOKENS, SYNTAX_MAX_BYTES } from "../core/syntax/types.ts";
import type { LanguagePack } from "../core/syntax/types.ts";
import type { ScrollPosition, SelectionRange } from "../core/types.ts";

export const MAX_MATCH_SPANS = 500;

export interface EditorViewCallbacks {
  readonly onCommit: (input: {
    readonly newText: string;
    readonly editKind: "typing" | "delete" | "paste" | "cut" | "replace";
    readonly selectionBefore: SelectionRange;
    readonly selectionAfter: SelectionRange;
    readonly scrollBefore: ScrollPosition;
    readonly scrollAfter: ScrollPosition;
  }) => void;
  readonly onCursorChange: (info: { readonly line: number; readonly col: number; readonly chars: number }) => void;
  readonly onPasteRejected: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly getEncodeOptions: () => { readonly hasBom: boolean; readonly lineEnding: LineEnding };
  readonly isMarkdownTab?: () => boolean;
}

export class EditorView {
  readonly element: HTMLDivElement;
  private readonly gutter: HTMLDivElement;
  private readonly editorStack: HTMLDivElement;
  private readonly highlightPre: HTMLPreElement;
  private readonly textarea: HTMLTextAreaElement;
  private readonly callbacks: EditorViewCallbacks;
  private composing = false;
  private disposed = false;
  private pack: LanguagePack | null = null;
  private tabWidth: TabWidth = 2;
  private insertSpaces = false;
  private showWhitespace = false;
  private findMatches: readonly FindMatch[] = [];
  private activeFindIndex = -1;
  private rectSelection: RectSelection | null = null;
  private rectDragCleanup: (() => void) | null = null;
  private suppressNextClickClear = false;
  private measureCanvas: HTMLCanvasElement | null = null;
  private cachedMeasureFont = "";
  private cachedCharWidth = 0;
  private highlightRafId: number | null = null;
  private highlightVisible = false;
  private pendingExternalValue: string | null = null;
  private pendingEditKind: "paste" | "cut" | null = null;
  private lastKnownValue = "";
  private lastHighlightedText: string | null = null;
  private lastHighlightedPack: LanguagePack | null = null;
  private lastHighlightedWhitespace = false;
  private lastHighlightedFindSig = "";
  private lastHighlightedRectSig = "";
  private lastHighlightedTabWidth: TabWidth = 2;
  private lastSelection: SelectionRange = { start: 0, end: 0 };
  private lastScroll: ScrollPosition = { top: 0, left: 0 };
  private lastRenderedLineCount = 0;
  private activeLine = -1;

  constructor(callbacks: EditorViewCallbacks) {
    this.callbacks = callbacks;
    this.element = document.createElement("div");
    this.element.className = "pane-body";

    this.gutter = document.createElement("div");
    this.gutter.className = "gutter";

    this.editorStack = document.createElement("div");
    this.editorStack.className = "editor-stack";

    this.highlightPre = document.createElement("pre");
    this.highlightPre.className = "editor-highlight";
    this.highlightPre.setAttribute("aria-hidden", "true");

    this.textarea = document.createElement("textarea");
    this.textarea.className = "editor-textarea";
    this.textarea.spellcheck = false;
    this.textarea.autocomplete = "off";

    this.editorStack.append(this.highlightPre, this.textarea);
    this.element.append(this.gutter, this.editorStack);
    this.bindEvents();
    this.renderGutter("", 1);
  }

  private bindEvents(): void {
    this.textarea.addEventListener("scroll", () => {
      this.syncOverlayScroll();
      this.lastScroll = { top: this.textarea.scrollTop, left: this.textarea.scrollLeft };
    });

    this.textarea.addEventListener("compositionstart", () => {
      this.composing = true;
      this.stopRectDrag();
      this.clearRectSelection();
      this.cancelHighlightFrame();
      if (this.showWhitespace) {
        // 空白可視化 ON 時は、背面テキストを透明化したまま空白/全角スペース/タブ記号のみ同期表示する
        this.editorStack.classList.add("is-composing");
        this.scheduleHighlight(true);
      } else {
        // OFF 時は従来どおり 3 点ガード（背面非表示・前面文字色復元・再描画スキップ）
        this.editorStack.classList.remove("is-composing");
        this.setHighlightVisible(false);
      }
    });

    this.textarea.addEventListener("compositionupdate", () => {
      if (this.composing && this.showWhitespace) {
        this.scheduleHighlight();
      }
    });

    this.textarea.addEventListener("compositionend", () => {
      this.composing = false;
      this.editorStack.classList.remove("is-composing");
      if (this.pendingExternalValue !== null) {
        const next = this.pendingExternalValue;
        this.pendingExternalValue = null;
        this.applyValue(next, this.lastSelection, this.lastScroll);
        return;
      }
      this.emitCommit("typing");
      this.syncOverlayScroll();
      this.scheduleHighlight(true);
    });

    this.textarea.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || this.composing) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        this.textarea.focus();
        const anchor = this.clientPointToRectPoint(event.clientX, event.clientY);
        this.suppressNextClickClear = true;
        this.setRectSelection({ anchor, active: anchor });
        this.moveNativeCaretToRectPoint(anchor);
        this.startRectDrag(anchor);
        return;
      }
      if (this.rectSelection !== null) {
        this.clearRectSelection();
      }
    });

    this.textarea.addEventListener("keydown", (event) => {
      if (event.isComposing || this.composing) return;
      const mod = event.ctrlKey || event.metaKey;

      if (event.key === "Escape" && !mod && !event.altKey && !event.shiftKey) {
        if (this.rectSelection !== null) {
          event.preventDefault();
          event.stopPropagation();
          this.clearRectSelection();
        }
        return;
      }

      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !mod &&
        !event.altKey &&
        this.rectSelection !== null
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.performRectDelete("delete");
        return;
      }

      if (
        !event.altKey &&
        !mod &&
        this.rectSelection !== null &&
        (event.key === "ArrowUp" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowLeft" ||
          event.key === "ArrowRight" ||
          event.key === "Home" ||
          event.key === "End" ||
          event.key === "PageUp" ||
          event.key === "PageDown")
      ) {
        this.clearRectSelection();
        return;
      }

      if (event.key === "Tab" && !mod && !event.altKey) {
        this.clearRectSelection();
        event.preventDefault();
        event.stopPropagation();
        const selection: SelectionRange = {
          start: this.textarea.selectionStart,
          end: this.textarea.selectionEnd,
        };
        const result = event.shiftKey
          ? applyOutdent(this.textarea.value, selection, this.tabWidth)
          : applyIndent(this.textarea.value, selection, this.tabWidth, this.insertSpaces);
        this.applyLocalEdit(result.text, result.selection, "replace");
        return;
      }

      if (event.key === "Enter" && !mod && !event.altKey && !event.shiftKey) {
        this.clearRectSelection();
        event.preventDefault();
        event.stopPropagation();
        const selection: SelectionRange = {
          start: this.textarea.selectionStart,
          end: this.textarea.selectionEnd,
        };
        const result = applyAutoIndentEnter(
          this.textarea.value,
          selection,
          this.tabWidth,
          this.insertSpaces,
        );
        this.applyLocalEdit(result.text, result.selection, "typing");
        return;
      }

      if (
        event.altKey &&
        event.shiftKey &&
        !mod &&
        (event.key === "ArrowUp" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowLeft" ||
          event.key === "ArrowRight")
      ) {
        event.preventDefault();
        event.stopPropagation();
        const text = this.textarea.value;
        const lineCount = splitLineSlices(text).length;
        const base =
          this.rectSelection ??
          (() => {
            const point = offsetToRectPoint(text, this.textarea.selectionStart, this.tabWidth);
            return { anchor: point, active: point };
          })();
        const deltaLine = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        const deltaCol = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
        const next = extendRectSelection(base, deltaLine, deltaCol, lineCount);
        this.setRectSelection(next);
        this.moveNativeCaretToRectPoint(next.active);
        return;
      }

      if (event.altKey && !event.shiftKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        this.clearRectSelection();
        event.preventDefault();
        event.stopPropagation();
        const selection: SelectionRange = {
          start: this.textarea.selectionStart,
          end: this.textarea.selectionEnd,
        };
        const result = moveLines(
          this.textarea.value,
          selection,
          event.key === "ArrowUp" ? "up" : "down",
        );
        this.applyLocalEdit(result.text, result.selection, "replace");
        return;
      }

      if (!mod || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "d" && event.shiftKey) {
        this.clearRectSelection();
        event.preventDefault();
        event.stopPropagation();
        const result = duplicateLines(
          this.textarea.value,
          {
            start: this.textarea.selectionStart,
            end: this.textarea.selectionEnd,
          },
          "down",
        );
        this.applyLocalEdit(result.text, result.selection, "replace");
        return;
      }
      if (key === "k" && event.shiftKey) {
        this.clearRectSelection();
        event.preventDefault();
        event.stopPropagation();
        const result = deleteLines(this.textarea.value, {
          start: this.textarea.selectionStart,
          end: this.textarea.selectionEnd,
        });
        this.applyLocalEdit(result.text, result.selection, "delete");
        return;
      }
      if (key === "z" && event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.callbacks.onRedo();
      } else if (key === "z") {
        event.preventDefault();
        event.stopPropagation();
        this.callbacks.onUndo();
      } else if (key === "y") {
        event.preventDefault();
        event.stopPropagation();
        this.callbacks.onRedo();
      } else if ((key === "b" || key === "i") && !event.shiftKey && this.callbacks.isMarkdownTab?.()) {
        event.preventDefault();
        event.stopPropagation();
        const marker = key === "b" ? "**" : "*";
        const wrapped = toggleMarkdownWrap(
          this.textarea.value,
          this.textarea.selectionStart,
          this.textarea.selectionEnd,
          marker,
        );
        if (wouldExceedEncodedLimit(wrapped.text, this.callbacks.getEncodeOptions())) {
          this.callbacks.onPasteRejected();
          return;
        }
        this.snapshotState();
        const prevScrollTop = this.textarea.scrollTop;
        const prevScrollLeft = this.textarea.scrollLeft;
        this.textarea.value = wrapped.text;
        this.textarea.setSelectionRange(wrapped.selectionStart, wrapped.selectionEnd);
        this.textarea.scrollTop = prevScrollTop;
        this.textarea.scrollLeft = prevScrollLeft;
        this.emitCommit("replace");
      }
    });

    this.textarea.addEventListener("copy", (event) => {
      if (this.rectSelection === null || this.composing) return;
      const copied = copyRect(this.textarea.value, this.rectSelection, this.tabWidth);
      if (event.clipboardData) {
        event.clipboardData.setData("text/plain", copied);
        event.preventDefault();
      }
    });

    this.textarea.addEventListener("paste", (event) => {
      const pasted = event.clipboardData?.getData("text/plain") ?? "";
      if (!pasted) return;
      if (this.rectSelection !== null && !this.composing) {
        event.preventDefault();
        const res = pasteRect(this.textarea.value, this.rectSelection, pasted, this.tabWidth);
        if (res.text !== this.textarea.value) {
          if (this.applyLocalEdit(res.text, res.selection, "paste")) {
            this.setRectSelection(res.rect);
          }
        }
        return;
      }
      const start = this.textarea.selectionStart;
      const end = this.textarea.selectionEnd;
      const candidate =
        this.textarea.value.slice(0, start) + pasted + this.textarea.value.slice(end);
      if (wouldExceedEncodedLimit(candidate, this.callbacks.getEncodeOptions())) {
        event.preventDefault();
        this.callbacks.onPasteRejected();
        return;
      }
      this.snapshotState();
      this.pendingEditKind = "paste";
      queueMicrotask(() => {
        if (this.pendingEditKind === "paste") this.pendingEditKind = null;
      });
    });

    this.textarea.addEventListener("cut", (event) => {
      if (this.rectSelection !== null && !this.composing) {
        event.preventDefault();
        const copied = copyRect(this.textarea.value, this.rectSelection, this.tabWidth);
        event.clipboardData?.setData("text/plain", copied);
        this.performRectDelete("cut");
        return;
      }
      this.snapshotState();
      this.pendingEditKind = "cut";
      queueMicrotask(() => {
        if (this.pendingEditKind === "cut") this.pendingEditKind = null;
      });
    });

    this.textarea.addEventListener("input", () => {
      if (this.rectSelection !== null) {
        this.clearRectSelection();
      }
      this.updateCursorUi();
      if (this.composing) {
        if (this.showWhitespace) this.scheduleHighlight();
        return;
      }
      const explicitKind = this.pendingEditKind;
      this.pendingEditKind = null;
      const kind =
        explicitKind ??
        (this.textarea.value.length < this.lastKnownValue.length ? "delete" : "typing");
      this.emitCommit(kind);
      this.scheduleHighlight();
    });

    this.textarea.addEventListener("click", () => {
      if (this.suppressNextClickClear) {
        this.suppressNextClickClear = false;
      } else if (this.rectSelection !== null) {
        this.clearRectSelection();
      }
      this.snapshotState();
      this.updateCursorUi();
    });
    this.textarea.addEventListener("keyup", () => {
      this.snapshotState();
      this.updateCursorUi();
    });
    this.textarea.addEventListener("focus", () => {
      this.updateCursorUi();
    });
  }

  private snapshotState(): void {
    this.lastSelection = {
      start: this.textarea.selectionStart,
      end: this.textarea.selectionEnd,
    };
    this.lastScroll = {
      top: this.textarea.scrollTop,
      left: this.textarea.scrollLeft,
    };
  }

  private emitCommit(editKind: "typing" | "delete" | "paste" | "cut" | "replace"): void {
    const newText = this.textarea.value;
    if (newText === this.lastKnownValue) return;
    const selectionAfter: SelectionRange = {
      start: this.textarea.selectionStart,
      end: this.textarea.selectionEnd,
    };
    const scrollAfter: ScrollPosition = {
      top: this.textarea.scrollTop,
      left: this.textarea.scrollLeft,
    };
    this.callbacks.onCommit({
      newText,
      editKind,
      selectionBefore: this.lastSelection,
      selectionAfter,
      scrollBefore: this.lastScroll,
      scrollAfter,
    });
    this.lastKnownValue = newText;
    this.lastSelection = selectionAfter;
    this.lastScroll = scrollAfter;
    this.updateCursorUi();
  }

  private updateCursorUi(): void {
    const val = this.textarea.value;
    const pos = this.textarea.selectionStart;
    let line = 1;
    let lastNl = -1;
    for (let i = 0; i < pos; i++) {
      if (val.charCodeAt(i) === 10) {
        line++;
        lastNl = i;
      }
    }
    const col = pos - lastNl;
    this.renderGutter(val, line);
    this.gutter.scrollTop = this.textarea.scrollTop;
    this.callbacks.onCursorChange({ line, col, chars: val.length });
  }

  /**
   * 差分で行番号ノードを増減し、巨大ファイル改行時の全再構築を防ぐ。
   */
  private renderGutter(text: string, activeLine: number): void {
    let lineCount = 1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) lineCount++;
    }
    if (lineCount > this.lastRenderedLineCount) {
      const frag = document.createDocumentFragment();
      for (let i = this.lastRenderedLineCount + 1; i <= lineCount; i++) {
        const row = document.createElement("div");
        row.className = "gutter-line";
        row.textContent = String(i);
        frag.appendChild(row);
      }
      this.gutter.appendChild(frag);
      this.lastRenderedLineCount = lineCount;
    } else if (lineCount < this.lastRenderedLineCount) {
      while (this.lastRenderedLineCount > lineCount && this.gutter.lastElementChild) {
        this.gutter.lastElementChild.remove();
        this.lastRenderedLineCount--;
      }
    }
    if (this.activeLine !== activeLine) {
      const prev = this.gutter.children[this.activeLine - 1];
      if (prev) prev.classList.remove("active");
      const next = this.gutter.children[activeLine - 1];
      if (next) next.classList.add("active");
      this.activeLine = activeLine;
    }
  }

  applyValue(
    text: string,
    selection: SelectionRange = { start: 0, end: 0 },
    scroll: ScrollPosition = { top: 0, left: 0 },
  ): void {
    if (this.composing) {
      this.pendingExternalValue = text;
      this.lastSelection = selection;
      this.lastScroll = scroll;
      return;
    }
    this.stopRectDrag();
    this.clearRectSelection();
    this.textarea.value = text;
    this.lastKnownValue = text;
    const clampedStart = Math.max(0, Math.min(text.length, selection.start));
    const clampedEnd = Math.max(0, Math.min(text.length, selection.end));
    this.textarea.setSelectionRange(clampedStart, clampedEnd);
    this.textarea.scrollTop = scroll.top;
    this.textarea.scrollLeft = scroll.left;
    this.lastSelection = { start: clampedStart, end: clampedEnd };
    this.lastScroll = { top: this.textarea.scrollTop, left: this.textarea.scrollLeft };
    this.updateCursorUi();
    this.syncOverlayScroll();
    this.scheduleHighlight();
  }

  applyLocalEdit(
    nextText: string,
    selection: SelectionRange,
    editKind: "typing" | "delete" | "paste" | "cut" | "replace",
  ): boolean {
    if (nextText === this.textarea.value) return false;
    if (wouldExceedEncodedLimit(nextText, this.callbacks.getEncodeOptions())) {
      this.callbacks.onPasteRejected();
      return false;
    }
    this.snapshotState();
    const prevScrollTop = this.textarea.scrollTop;
    const prevScrollLeft = this.textarea.scrollLeft;
    this.textarea.value = nextText;
    const clampedStart = Math.max(0, Math.min(nextText.length, selection.start));
    const clampedEnd = Math.max(clampedStart, Math.min(nextText.length, selection.end));
    this.textarea.setSelectionRange(clampedStart, clampedEnd);
    this.textarea.scrollTop = prevScrollTop;
    this.textarea.scrollLeft = prevScrollLeft;
    this.emitCommit(editKind);
    this.scheduleHighlight();
    return true;
  }

  selectRangeAndScroll(selection: SelectionRange): void {
    const val = this.textarea.value;
    const start = Math.max(0, Math.min(val.length, selection.start));
    const end = Math.max(start, Math.min(val.length, selection.end));
    this.textarea.focus();
    this.textarea.setSelectionRange(start, end);

    // 選択先頭行がビューポート内へ収まるようにスクロール位置を合わせる
    let lineIndex = 0;
    for (let i = 0; i < start; i++) {
      if (val.charCodeAt(i) === 10) lineIndex++;
    }
    const lineHeight =
      parseFloat(window.getComputedStyle(this.textarea).lineHeight) || 22;
    const targetY = lineIndex * lineHeight;
    const viewHeight = this.textarea.clientHeight;
    if (targetY < this.textarea.scrollTop || targetY + lineHeight > this.textarea.scrollTop + viewHeight) {
      this.textarea.scrollTop = Math.max(0, targetY - viewHeight / 3);
    }
    this.snapshotState();
    this.updateCursorUi();
    this.syncOverlayScroll();
  }

  setFindHighlights(matches: readonly FindMatch[], activeIndex: number): void {
    this.findMatches = matches.length > MAX_MATCH_SPANS ? matches.slice(0, MAX_MATCH_SPANS) : matches;
    this.activeFindIndex = activeIndex;
    if (!this.needsOverlay()) {
      this.clearHighlight();
      return;
    }
    this.scheduleHighlight(true);
  }

  setLanguagePack(pack: LanguagePack | null): void {
    if (this.pack === pack) return;
    this.pack = pack;
    if (!this.needsOverlay()) {
      this.clearHighlight();
      return;
    }
    this.scheduleHighlight(true);
  }

  setEditorOptions(options: {
    readonly tabWidth: TabWidth;
    readonly insertSpaces: boolean;
    readonly showWhitespace: boolean;
  }): void {
    const wsChanged = this.showWhitespace !== options.showWhitespace;
    const tabChanged = this.tabWidth !== options.tabWidth;
    this.tabWidth = options.tabWidth;
    this.insertSpaces = options.insertSpaces;
    this.showWhitespace = options.showWhitespace;
    if (wsChanged || (tabChanged && this.rectSelection !== null)) {
      if (!this.needsOverlay()) {
        this.clearHighlight();
      } else {
        this.scheduleHighlight(true);
      }
    }
    this.syncOverlayScroll();
  }

  private needsOverlay(): boolean {
    return (
      this.pack !== null ||
      this.showWhitespace ||
      this.findMatches.length > 0 ||
      this.rectSelection !== null
    );
  }

  private getRectSignature(rect: RectSelection | null): string {
    if (!rect) return "";
    return `${rect.anchor.line}:${rect.anchor.col}:${rect.active.line}:${rect.active.col}:${this.tabWidth}`;
  }

  private setRectSelection(rect: RectSelection | null): void {
    this.rectSelection = rect;
    this.editorStack.classList.toggle("has-rect-selection", rect !== null);
    if (!this.needsOverlay()) {
      this.clearHighlight();
      return;
    }
    this.scheduleHighlight(true);
  }

  private clearRectSelection(): void {
    if (this.rectSelection === null) return;
    this.setRectSelection(null);
  }

  private stopRectDrag(): void {
    if (this.rectDragCleanup) {
      this.rectDragCleanup();
      this.rectDragCleanup = null;
    }
  }

  private startRectDrag(anchor: RectPoint): void {
    this.stopRectDrag();
    const onMove = (moveEvent: MouseEvent): void => {
      if (this.disposed || this.composing) {
        this.stopRectDrag();
        return;
      }
      const active = this.clientPointToRectPoint(moveEvent.clientX, moveEvent.clientY);
      this.setRectSelection({ anchor, active });
      this.moveNativeCaretToRectPoint(active);
    };
    const onUp = (): void => {
      this.stopRectDrag();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    this.rectDragCleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }

  private getMonospaceCharWidth(): number {
    const style = window.getComputedStyle(this.textarea);
    const fontKey = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if (this.cachedMeasureFont === fontKey && this.cachedCharWidth > 0) {
      return this.cachedCharWidth;
    }
    if (!this.measureCanvas) {
      this.measureCanvas = document.createElement("canvas");
    }
    const ctx = this.measureCanvas.getContext("2d");
    const fontSize = parseFloat(style.fontSize) || 13;
    let width = fontSize * 0.6;
    if (ctx) {
      ctx.font = fontKey;
      const sample = "0".repeat(16);
      const measured = ctx.measureText(sample).width / sample.length;
      if (Number.isFinite(measured) && measured > 0) {
        width = measured;
      }
    }
    this.cachedMeasureFont = fontKey;
    this.cachedCharWidth = width;
    return width;
  }

  private clientPointToRectPoint(clientX: number, clientY: number): RectPoint {
    const rect = this.textarea.getBoundingClientRect();
    const style = window.getComputedStyle(this.textarea);
    const padLeft = parseFloat(style.paddingLeft) || 16;
    const padTop = parseFloat(style.paddingTop) || 12;
    const lineHeight = parseFloat(style.lineHeight) || 22;
    const charWidth = this.getMonospaceCharWidth();
    const lineCount = splitLineSlices(this.textarea.value).length;

    const relY = clientY - rect.top - padTop + this.textarea.scrollTop;
    const relX = clientX - rect.left - padLeft + this.textarea.scrollLeft;
    const line = Math.max(0, Math.min(lineCount - 1, Math.floor(relY / lineHeight)));
    const col = Math.max(0, Math.min(MAX_RECT_COL, Math.round(relX / charWidth)));
    return { line, col };
  }

  private moveNativeCaretToRectPoint(point: RectPoint): void {
    const offset = rectPointToOffset(this.textarea.value, point, this.tabWidth, "nearest");
    this.textarea.setSelectionRange(offset, offset);
    this.snapshotState();
    this.updateCursorUi();
  }

  private performRectDelete(editKind: "delete" | "cut"): void {
    if (!this.rectSelection) return;
    const res = deleteRect(this.textarea.value, this.rectSelection, this.tabWidth);
    if (res.text === this.textarea.value) {
      this.setRectSelection(res.rect);
      this.moveNativeCaretToRectPoint(res.rect.anchor);
      return;
    }
    if (this.applyLocalEdit(res.text, res.selection, editKind)) {
      this.setRectSelection(res.rect);
    }
  }

  private getFindSignature(activeMatches: readonly FindMatch[], activeIndex: number): string {
    if (activeMatches.length === 0) return "";
    const first = activeMatches[0];
    const last = activeMatches[activeMatches.length - 1];
    return `${activeMatches.length}:${activeIndex}:${first.start}:${last.end}`;
  }

  dispose(): void {
    this.disposed = true;
    this.stopRectDrag();
    this.cancelHighlightFrame();
    this.clearHighlight();
  }

  private cancelHighlightFrame(): void {
    if (this.highlightRafId !== null) {
      window.cancelAnimationFrame(this.highlightRafId);
      this.highlightRafId = null;
    }
  }

  private syncOverlayScroll(): void {
    const top = this.textarea.scrollTop;
    const left = this.textarea.scrollLeft;
    this.gutter.scrollTop = top;
    this.highlightPre.scrollTop = top;
    this.highlightPre.scrollLeft = left;
  }

  private setHighlightVisible(visible: boolean): void {
    if (this.highlightVisible === visible) return;
    this.highlightVisible = visible;
    this.editorStack.classList.toggle("has-highlight", visible);
  }

  private clearHighlight(): void {
    this.setHighlightVisible(false);
    if (this.lastHighlightedText !== null || this.highlightPre.childNodes.length > 0) {
      this.highlightPre.replaceChildren();
    }
    this.lastHighlightedText = null;
    this.lastHighlightedPack = null;
    this.lastHighlightedWhitespace = false;
    this.lastHighlightedFindSig = "";
    this.lastHighlightedRectSig = "";
  }

  private appendTextWithWhitespace(
    parent: DocumentFragment | HTMLElement,
    slice: string,
    budget: { remaining: number },
  ): boolean {
    if (!this.showWhitespace) {
      parent.appendChild(document.createTextNode(slice));
      return true;
    }
    let plainStart = 0;
    for (let i = 0; i < slice.length; i++) {
      const ch = slice.charCodeAt(i);
      if (ch !== 32 && ch !== 9 && ch !== 0x3000) continue;
      if (i > plainStart) {
        parent.appendChild(document.createTextNode(slice.slice(plainStart, i)));
      }
      if (budget.remaining <= 0) {
        return false;
      }
      budget.remaining--;
      const span = document.createElement("span");
      if (ch === 32) {
        span.className = "syn-ws-sp";
        span.textContent = " ";
      } else if (ch === 0x3000) {
        span.className = "syn-ws-zsp";
        span.textContent = "\u3000";
      } else {
        span.className = "syn-ws-tab";
        span.textContent = "\t";
      }
      parent.appendChild(span);
      plainStart = i + 1;
    }
    if (plainStart < slice.length) {
      parent.appendChild(document.createTextNode(slice.slice(plainStart)));
    }
    return true;
  }

  private appendRangeWithMatches(
    parent: DocumentFragment | HTMLElement,
    fullText: string,
    start: number,
    end: number,
    matches: readonly FindMatch[],
    activeIndex: number,
    matchState: { index: number },
    rectSpans: readonly RectLineSpan[],
    rectState: { index: number },
    budget: { remaining: number },
  ): boolean {
    if (matches.length === 0 && rectSpans.length === 0) {
      return this.appendTextWithWhitespace(parent, fullText.slice(start, end), budget);
    }
    let cursor = start;
    while (matchState.index < matches.length && matches[matchState.index].end <= cursor) {
      matchState.index++;
    }
    while (
      rectState.index < rectSpans.length &&
      (rectSpans[rectState.index].end < cursor ||
        (!rectSpans[rectState.index].isCaret && rectSpans[rectState.index].end === cursor))
    ) {
      rectState.index++;
    }

    while (cursor < end) {
      while (
        rectState.index < rectSpans.length &&
        rectSpans[rectState.index].isCaret &&
        rectSpans[rectState.index].start === cursor
      ) {
        if (budget.remaining <= 0) return false;
        budget.remaining--;
        const caret = document.createElement("span");
        caret.className = "syn-rect-caret";
        parent.appendChild(caret);
        rectState.index++;
      }

      const activeMatch =
        matchState.index < matches.length && matches[matchState.index].start < end
          ? matches[matchState.index]
          : null;
      const activeRect =
        rectState.index < rectSpans.length &&
        (rectSpans[rectState.index].start < end ||
          (rectSpans[rectState.index].isCaret && rectSpans[rectState.index].start < end))
          ? rectSpans[rectState.index]
          : null;

      const inMatch = activeMatch !== null && activeMatch.start <= cursor && activeMatch.end > cursor;
      const inRect =
        activeRect !== null &&
        !activeRect.isCaret &&
        activeRect.start <= cursor &&
        activeRect.end > cursor;

      let nextEnd = end;
      if (activeMatch) {
        const boundary = inMatch ? activeMatch.end : activeMatch.start;
        if (boundary > cursor && boundary < nextEnd) nextEnd = boundary;
      }
      if (activeRect) {
        const boundary = inRect ? activeRect.end : activeRect.start;
        if (boundary > cursor && boundary < nextEnd) nextEnd = boundary;
      }

      let target: DocumentFragment | HTMLElement = parent;
      let outer: HTMLElement | null = null;
      if (inMatch && activeMatch) {
        const matchSpan = document.createElement("span");
        matchSpan.className =
          matchState.index === activeIndex ? "syn-match syn-match-active" : "syn-match";
        outer = matchSpan;
        target = matchSpan;
      }
      if (inRect) {
        const rectSpan = document.createElement("span");
        rectSpan.className = "syn-rect";
        if (outer) {
          outer.appendChild(rectSpan);
        } else {
          outer = rectSpan;
        }
        target = rectSpan;
      }

      if (!this.appendTextWithWhitespace(target, fullText.slice(cursor, nextEnd), budget)) {
        return false;
      }
      if (outer) {
        parent.appendChild(outer);
      }

      cursor = nextEnd;
      if (activeMatch && activeMatch.end <= cursor) {
        matchState.index++;
      }
      if (activeRect && !activeRect.isCaret && activeRect.end <= cursor) {
        rectState.index++;
      }
    }
    return true;
  }

  private exceedsPlainOverlayLimits(text: string): boolean {
    if (text.length > SYNTAX_MAX_BYTES) return true;
    let lineLen = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch === 10 || ch === 13) {
        lineLen = 0;
      } else if (++lineLen > MAX_LINE_CHARS) {
        return true;
      }
    }
    return false;
  }

  private scheduleHighlight(force = false): void {
    if (this.disposed) return;
    if (this.composing && !this.showWhitespace) return;
    if (!this.needsOverlay()) {
      this.clearHighlight();
      return;
    }
    const effectivePack = this.composing ? null : this.pack;
    const effectiveMatches = this.composing ? [] : this.findMatches;
    const effectiveRect = this.composing ? null : this.rectSelection;
    const findSig = this.getFindSignature(effectiveMatches, this.activeFindIndex);
    const rectSig = this.getRectSignature(effectiveRect);
    if (
      !force &&
      this.lastHighlightedPack === effectivePack &&
      this.lastHighlightedWhitespace === this.showWhitespace &&
      this.lastHighlightedFindSig === findSig &&
      this.lastHighlightedRectSig === rectSig &&
      this.lastHighlightedTabWidth === this.tabWidth &&
      this.lastHighlightedText === this.textarea.value
    ) {
      this.setHighlightVisible(true);
      this.syncOverlayScroll();
      return;
    }
    if (this.highlightRafId !== null) return;
    this.highlightRafId = window.requestAnimationFrame(() => {
      this.highlightRafId = null;
      this.renderHighlightNow(force);
    });
  }

  private renderHighlightNow(force = false): void {
    if (this.disposed) return;
    if (this.composing && !this.showWhitespace) return;
    // IME 変換中は構文トークナイズ・検索一致・矩形選択をスキップし、空白記号のみ軽量描画する
    const pack = this.composing ? null : this.pack;
    const matches = this.composing ? [] : this.findMatches;
    const rect = this.composing ? null : this.rectSelection;
    if (!pack && !this.showWhitespace && matches.length === 0 && !rect) {
      this.clearHighlight();
      return;
    }
    const text = this.textarea.value;
    const findSig = this.getFindSignature(matches, this.activeFindIndex);
    const rectSig = this.getRectSignature(rect);
    if (
      !force &&
      this.lastHighlightedPack === pack &&
      this.lastHighlightedWhitespace === this.showWhitespace &&
      this.lastHighlightedFindSig === findSig &&
      this.lastHighlightedRectSig === rectSig &&
      this.lastHighlightedTabWidth === this.tabWidth &&
      this.lastHighlightedText === text
    ) {
      this.setHighlightVisible(true);
      this.syncOverlayScroll();
      return;
    }
    const rectSpans = rect ? getRectLineSpans(text, rect, this.tabWidth) : [];
    const frag = document.createDocumentFragment();
    const budget = { remaining: MAX_TOKENS };
    const matchState = { index: 0 };
    const rectState = { index: 0 };

    if (pack) {
      const res = tokenize(text, pack);
      if (!res.ok) {
        // 上限超過時は背面 <pre> を非表示かつ空にしてプレーン <textarea> へ完全復帰
        this.clearHighlight();
        return;
      }
      for (let i = 0; i < res.tokens.length; i++) {
        const token = res.tokens[i];
        if (token.kind === "plain") {
          if (
            !this.appendRangeWithMatches(
              frag,
              text,
              token.start,
              token.end,
              matches,
              this.activeFindIndex,
              matchState,
              rectSpans,
              rectState,
              budget,
            )
          ) {
            this.clearHighlight();
            return;
          }
        } else {
          const span = document.createElement("span");
          span.className = `syn-${token.kind}`;
          if (
            !this.appendRangeWithMatches(
              span,
              text,
              token.start,
              token.end,
              matches,
              this.activeFindIndex,
              matchState,
              rectSpans,
              rectState,
              budget,
            )
          ) {
            this.clearHighlight();
            return;
          }
          frag.appendChild(span);
        }
      }
    } else {
      if (this.exceedsPlainOverlayLimits(text)) {
        this.clearHighlight();
        return;
      }
      if (
        !this.appendRangeWithMatches(
          frag,
          text,
          0,
          text.length,
          matches,
          this.activeFindIndex,
          matchState,
          rectSpans,
          rectState,
          budget,
        )
      ) {
        this.clearHighlight();
        return;
      }
    }
    while (
      rectState.index < rectSpans.length &&
      rectSpans[rectState.index].isCaret &&
      rectSpans[rectState.index].start === text.length
    ) {
      if (budget.remaining <= 0) {
        this.clearHighlight();
        return;
      }
      budget.remaining--;
      const caret = document.createElement("span");
      caret.className = "syn-rect-caret";
      frag.appendChild(caret);
      rectState.index++;
    }
    // 末尾が改行のとき <pre> のスクロール高さが <textarea> より 1 行短くなるのを補正
    if (text.endsWith("\n")) {
      frag.appendChild(document.createTextNode("\n"));
    }
    this.highlightPre.replaceChildren(frag);
    this.lastHighlightedText = text;
    this.lastHighlightedPack = pack;
    this.lastHighlightedWhitespace = this.showWhitespace;
    this.lastHighlightedFindSig = findSig;
    this.lastHighlightedRectSig = rectSig;
    this.lastHighlightedTabWidth = this.tabWidth;
    this.setHighlightVisible(true);
    this.syncOverlayScroll();
  }

  getValue(): string {
    return this.textarea.value;
  }

  getSelection(): SelectionRange {
    return { start: this.textarea.selectionStart, end: this.textarea.selectionEnd };
  }

  getScroll(): ScrollPosition {
    return { top: this.textarea.scrollTop, left: this.textarea.scrollLeft };
  }

  focus(): void {
    this.textarea.focus();
  }
}
