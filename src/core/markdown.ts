export const MAX_MARKDOWN_NODES = 10_000;

export type MdInlineNode =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "bold"; readonly children: MdInlineNode[] }
  | { readonly type: "italic"; readonly children: MdInlineNode[] }
  | { readonly type: "code"; readonly value: string }
  | { readonly type: "link"; readonly label: string; readonly href: string };

export type MdBlockNode =
  | { readonly type: "heading"; readonly level: 1 | 2 | 3 | 4 | 5 | 6; readonly children: MdInlineNode[] }
  | { readonly type: "paragraph"; readonly children: MdInlineNode[] }
  | { readonly type: "list"; readonly ordered: boolean; readonly items: MdInlineNode[][] }
  | { readonly type: "blockquote"; readonly children: MdInlineNode[] }
  | { readonly type: "code_block"; readonly lang: string; readonly code: string }
  | { readonly type: "hr" };

export interface MdDocument {
  readonly blocks: MdBlockNode[];
  readonly truncated: boolean;
}

export function sanitizeMarkdownUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // 制御文字（タブ/改行含む）が暗黙除去されてバイパスされるのを防止
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  return parsed.href;
}

function findBalancedParenEnd(text: string, startAfterOpen: number): number {
  let depth = 0;
  for (let i = startAfterOpen; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      if (depth === 0) return i;
      depth--;
    }
  }
  return -1;
}

function parseInline(
  text: string,
  budget: { remaining: number; truncated: boolean },
  depth = 0,
): MdInlineNode[] {
  const nodes: MdInlineNode[] = [];
  if (depth > 4) {
    if (budget.remaining > 0) {
      budget.remaining--;
      nodes.push({ type: "text", value: text });
    } else {
      budget.truncated = true;
    }
    return nodes;
  }

  let i = 0;
  let buf = "";
  let noCode = false;
  let noLink = false;
  let noBold = false;
  let noItalic = false;

  const consumeBudget = (): boolean => {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      return false;
    }
    budget.remaining--;
    return true;
  };

  const flushText = (): boolean => {
    if (!buf) return budget.remaining > 0;
    if (!consumeBudget()) {
      buf = "";
      return false;
    }
    nodes.push({ type: "text", value: buf });
    buf = "";
    return true;
  };

  while (i < text.length) {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      return nodes;
    }

    // インラインコード `...`
    if (!noCode && text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        if (!flushText() || !consumeBudget()) return nodes;
        nodes.push({ type: "code", value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
      if (end < 0) noCode = true;
    }

    // リンク [label](url)（label 内の `]` 跨ぎ禁止＋URL 括弧バランス対応）
    if (!noLink && text[i] === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket < 0) {
        noLink = true;
      } else if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const endParen = findBalancedParenEnd(text, closeBracket + 2);
        if (endParen < 0) {
          noLink = true;
        } else if (endParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, endParen);
          const safeHref = sanitizeMarkdownUrl(rawUrl);
          if (!flushText() || !consumeBudget()) return nodes;
          if (safeHref) {
            nodes.push({ type: "link", label, href: safeHref });
          } else {
            nodes.push({ type: "text", value: `[${label}](${rawUrl})` });
          }
          i = endParen + 1;
          continue;
        }
      }
    }

    // 太字 **...**
    if (!noBold && text[i] === "*" && text[i + 1] === "*") {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        if (!flushText() || !consumeBudget()) return nodes;
        nodes.push({
          type: "bold",
          children: parseInline(text.slice(i + 2, end), budget, depth + 1),
        });
        i = end + 2;
        continue;
      }
      if (end < 0) noBold = true;
    }

    // 斜体 *...*
    if (!noItalic && text[i] === "*" && text[i + 1] !== "*") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1) {
        if (!flushText() || !consumeBudget()) return nodes;
        nodes.push({
          type: "italic",
          children: parseInline(text.slice(i + 1, end), budget, depth + 1),
        });
        i = end + 1;
        continue;
      }
      if (end < 0) noItalic = true;
    }

    buf += text[i];
    i++;
  }

  flushText();
  return nodes;
}

/**
 * HTML 文字列を一切生成しない安全・最小 Markdown AST パーサ。
 * 生 HTML タグはテキストノードとして扱い、`http:` / `https:` 以外のリンクは無効化する。
 */
export function parseMarkdown(source: string, maxNodes = MAX_MARKDOWN_NODES): MdDocument {
  const blocks: MdBlockNode[] = [];
  const budget = { remaining: Math.max(1, maxNodes), truncated: false };
  const lines = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  const consumeBlock = (): boolean => {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      return false;
    }
    budget.remaining--;
    return true;
  };

  let i = 0;
  let paragraphBuf: string[] = [];

  const flushParagraph = (): boolean => {
    if (paragraphBuf.length === 0) return budget.remaining > 0;
    if (!consumeBlock()) {
      paragraphBuf = [];
      return false;
    }
    const content = paragraphBuf.join(" ");
    paragraphBuf = [];
    blocks.push({
      type: "paragraph",
      children: parseInline(content, budget),
    });
    return true;
  };

  while (i < lines.length) {
    if (budget.remaining <= 0) {
      budget.truncated = true;
      break;
    }

    const line = lines[i];

    // フェンスコードブロック
    const fenceMatch = /^```([^\s`]*)\s*$/.exec(line);
    if (fenceMatch) {
      if (!flushParagraph() || !consumeBlock()) break;
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code_block", lang, code: codeLines.join("\n") });
      continue;
    }

    // 水平線
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      if (!flushParagraph() || !consumeBlock()) break;
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 見出し #..######
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      if (!flushParagraph() || !consumeBlock()) break;
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        type: "heading",
        level,
        children: parseInline(headingMatch[2], budget),
      });
      i++;
      continue;
    }

    // 引用 >
    if (/^>\s?/.test(line)) {
      if (!flushParagraph() || !consumeBlock()) break;
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({
        type: "blockquote",
        children: parseInline(quoteLines.join(" "), budget),
      });
      continue;
    }

    // 箇条書きリスト
    if (/^[-*]\s+/.test(line)) {
      if (!flushParagraph() || !consumeBlock()) break;
      const items: MdInlineNode[][] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        if (!consumeBlock()) break;
        items.push(parseInline(lines[i].replace(/^[-*]\s+/, ""), budget));
        i++;
      }
      if (items.length > 0) blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // 番号付きリスト
    if (/^\d+\.\s+/.test(line)) {
      if (!flushParagraph() || !consumeBlock()) break;
      const items: MdInlineNode[][] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        if (!consumeBlock()) break;
        items.push(parseInline(lines[i].replace(/^\d+\.\s+/, ""), budget));
        i++;
      }
      if (items.length > 0) blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      i++;
      continue;
    }

    paragraphBuf.push(line.trim());
    i++;
  }

  flushParagraph();
  return { blocks, truncated: budget.truncated };
}
