// The public rail model exposes levels but not the rendered order across pins and
// expanded places. Read the stock links at invocation time, never a cached list.
export function neighbour(rail: Element, direction: -1 | 1) {
  const rows = new Map<string, HTMLAnchorElement>();
  let current: string | undefined;
  for (const link of rail.querySelectorAll<HTMLAnchorElement>("a[data-coding-row][href]")) {
    const item = link.closest("[data-coding-item], [data-coding-pinned-item]");
    const id = link.dataset.codingRow;
    if (!id || !item || (item.getAttribute("data-coding-item-of") !== "session" &&
      item.getAttribute("data-coding-pinned-item") !== id)) continue;
    if (link.closest('[hidden], [aria-disabled="true"], [data-coding-archived-row]')) continue;
    if (!rows.has(id)) rows.set(id, link);
    if (link.getAttribute("aria-current") === "page") current = id;
  }
  if (!current || rows.size < 2) return;
  const index = [...rows.keys()].indexOf(current);
  return [...rows.values()][(index + direction + rows.size) % rows.size];
}
