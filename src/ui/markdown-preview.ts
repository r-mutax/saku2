import { parseMarkdown, sanitizeMarkdownUrl } from "../core/markdown.ts";
import type { MdInlineNode } from "../core/markdown.ts";

function appendInlineNodes(parent: HTMLElement, nodes: readonly MdInlineNode[]): void {
  for (const node of nodes) {
    if (node.type === "text") {
      parent.appendChild(document.createTextNode(node.value));
    } else if (node.type === "code") {
      const code = document.createElement("code");
      code.textContent = node.value;
      parent.appendChild(code);
    } else if (node.type === "bold") {
      const strong = document.createElement("strong");
      appendInlineNodes(strong, node.children);
      parent.appendChild(strong);
    } else if (node.type === "italic") {
      const em = document.createElement("em");
      appendInlineNodes(em, node.children);
      parent.appendChild(em);
    } else if (node.type === "link") {
      const safeHref = sanitizeMarkdownUrl(node.href);
      if (!safeHref) {
        parent.appendChild(document.createTextNode(node.label));
        continue;
      }
      const a = document.createElement("a");
      a.href = safeHref;
      a.rel = "noopener noreferrer";
      a.textContent = node.label;
      // 外部通信ゼロ方針のため、未制御の新規 WebView2 ウィンドウを開かず安全に抑止
      a.addEventListener("click", (event) => {
        event.preventDefault();
        if (navigator.clipboard) {
          void navigator.clipboard.writeText(safeHref);
        }
      });
      a.title = `${safeHref} (click to copy)`;
      parent.appendChild(a);
    }
  }
}

/**
 * AST から `document.createElement` + `textContent` のみで安全に描画する。
 * DOM への生 HTML 注入 API は一切使用しない。
 */
export function renderMarkdownPreview(source: string, container: HTMLElement): void {
  const prevScrollTop = container.scrollTop;
  container.replaceChildren();
  const doc = parseMarkdown(source);
  const wrap = document.createElement("div");
  wrap.className = "md-view";

  for (const block of doc.blocks) {
    if (block.type === "heading") {
      const el = document.createElement(`h${block.level}`);
      appendInlineNodes(el, block.children);
      wrap.appendChild(el);
    } else if (block.type === "paragraph") {
      const p = document.createElement("p");
      appendInlineNodes(p, block.children);
      wrap.appendChild(p);
    } else if (block.type === "blockquote") {
      const bq = document.createElement("blockquote");
      appendInlineNodes(bq, block.children);
      wrap.appendChild(bq);
    } else if (block.type === "hr") {
      wrap.appendChild(document.createElement("hr"));
    } else if (block.type === "code_block") {
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = block.code;
      pre.appendChild(code);
      wrap.appendChild(pre);
    } else if (block.type === "list") {
      const list = document.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const li = document.createElement("li");
        appendInlineNodes(li, item);
        list.appendChild(li);
      }
      wrap.appendChild(list);
    }
  }

  container.appendChild(wrap);
  container.scrollTop = prevScrollTop;
}
