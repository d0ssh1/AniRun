/** Страница вместе с тем, что спрятано в Shadow DOM: у некоторых плееров видео лежит там. */
export function roots(root: Document | ShadowRoot = document, depth = 0): Array<Document | ShadowRoot> {
  const found = [root];
  if (depth > 3) return found;
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
    // Закрытое дерево видно только расширению; спрашивать о каждом элементе долго, а прячут так почти всегда свои теги.
    const inner = element.shadowRoot ?? (element.localName.includes('-') ? (chrome.dom.openOrClosedShadowRoot(element) as ShadowRoot | null) : null);
    if (inner) found.push(...roots(inner, depth + 1));
  }
  return found;
}

/** Документ или теневое дерево, в котором лежит элемент: полный экран и точки экрана спрашивают у него. */
export function rootOf(element: Element): Document | ShadowRoot {
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root : element.ownerDocument;
}
