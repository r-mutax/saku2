export interface MarkdownWrapResult {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

function countLeadingStars(s: string): number {
  let n = 0;
  while (n < s.length && s[n] === "*") n++;
  return n;
}

function countTrailingStars(s: string): number {
  let n = 0;
  while (n < s.length && s[s.length - 1 - n] === "*") n++;
  return n;
}

/**
 * 選択範囲（またはカーソル位置）に対して Markdown マーカー（`**` / `*`）をトグル付与・解除する。
 * `***word***` や `**a**` の境界では奇数/偶数個数を見て bold と italic を誤解除しない。
 */
export function toggleMarkdownWrap(
  text: string,
  selStart: number,
  selEnd: number,
  marker: "**" | "*",
): MarkdownWrapResult {
  const start = Math.max(0, Math.min(text.length, Math.min(selStart, selEnd)));
  const end = Math.max(0, Math.min(text.length, Math.max(selStart, selEnd)));
  const mLen = marker.length;

  let leftStars = 0;
  while (start - 1 - leftStars >= 0 && text[start - 1 - leftStars] === "*") {
    leftStars++;
  }
  let rightStars = 0;
  while (end + rightStars < text.length && text[end + rightStars] === "*") {
    rightStars++;
  }

  // 外側がすでに該当スタイルで囲まれている場合は解除
  const outerHasBold = leftStars >= 2 && rightStars >= 2;
  const outerHasItalic = leftStars % 2 === 1 && rightStars % 2 === 1;
  if ((marker === "**" && outerHasBold) || (marker === "*" && outerHasItalic)) {
    const next = text.slice(0, start - mLen) + text.slice(start, end) + text.slice(end + mLen);
    return { text: next, selectionStart: start - mLen, selectionEnd: end - mLen };
  }

  // 選択範囲自体が該当スタイルで始まり終わる場合も解除（`**a**` の `*` 誤解除を防止）
  const selected = text.slice(start, end);
  if (selected.length >= mLen * 2) {
    const selLead = countLeadingStars(selected);
    const selTrail = countTrailingStars(selected);
    const innerHasBold = selLead >= 2 && selTrail >= 2;
    const innerHasItalic = selLead % 2 === 1 && selTrail % 2 === 1;
    if ((marker === "**" && innerHasBold) || (marker === "*" && innerHasItalic)) {
      const inner = selected.slice(mLen, selected.length - mLen);
      const next = text.slice(0, start) + inner + text.slice(end);
      return { text: next, selectionStart: start, selectionEnd: start + inner.length };
    }
  }

  const next = text.slice(0, start) + marker + selected + marker + text.slice(end);
  return {
    text: next,
    selectionStart: start + mLen,
    selectionEnd: end + mLen,
  };
}
