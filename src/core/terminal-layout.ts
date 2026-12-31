export const DEFAULT_TERMINAL_HEIGHT = 160;
export const MIN_TERMINAL_HEIGHT = 120;
export const MAX_TERMINAL_HEIGHT = 480;

export const PTY_MIN_COLS = 20;
export const PTY_MAX_COLS = 300;
export const PTY_MIN_ROWS = 4;
export const PTY_MAX_ROWS = 120;

const APPROX_CHAR_WIDTH_PX = 7.4;
const APPROX_LINE_HEIGHT_PX = 17.4;
const TERMINAL_HORIZONTAL_CHROME_PX = 24;
const TERMINAL_VERTICAL_CHROME_PX = 66;

export interface PtyDimensions {
  readonly cols: number;
  readonly rows: number;
}

export function clampStoredTerminalHeight(raw: unknown): number {
  if (typeof raw === "string" && raw.trim() === "") {
    return DEFAULT_TERMINAL_HEIGHT;
  }
  const num = typeof raw === "string" ? Number(raw) : raw;
  if (typeof num !== "number" || !Number.isFinite(num)) {
    return DEFAULT_TERMINAL_HEIGHT;
  }
  return Math.max(MIN_TERMINAL_HEIGHT, Math.min(MAX_TERMINAL_HEIGHT, Math.round(num)));
}

export function clampTerminalHeight(raw: unknown, viewportHeight: number): number {
  const base = clampStoredTerminalHeight(raw);
  const safeViewport = Number.isFinite(viewportHeight) && viewportHeight > 0
    ? viewportHeight
    : 760;
  const dynamicMax = Math.max(
    MIN_TERMINAL_HEIGHT,
    Math.min(MAX_TERMINAL_HEIGHT, Math.floor(safeViewport * 0.6)),
  );
  return Math.max(MIN_TERMINAL_HEIGHT, Math.min(dynamicMax, base));
}

export function computePtySize(widthPx: number, heightPx: number): PtyDimensions {
  const usableW = Math.max(0, (Number.isFinite(widthPx) ? widthPx : 720) - TERMINAL_HORIZONTAL_CHROME_PX);
  const usableH = Math.max(0, (Number.isFinite(heightPx) ? heightPx : DEFAULT_TERMINAL_HEIGHT) - TERMINAL_VERTICAL_CHROME_PX);
  const cols = Math.floor(usableW / APPROX_CHAR_WIDTH_PX);
  const rows = Math.floor(usableH / APPROX_LINE_HEIGHT_PX);
  return {
    cols: Math.max(PTY_MIN_COLS, Math.min(PTY_MAX_COLS, cols)),
    rows: Math.max(PTY_MIN_ROWS, Math.min(PTY_MAX_ROWS, rows)),
  };
}
