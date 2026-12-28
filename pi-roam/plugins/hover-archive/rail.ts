import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MenuLevels, RailModel } from "@earendil-works/pi-roam/v1/web/coding";

// Roam 1.10 and 1.11 have no additive row control slot. Only use the stock desktop reveal group.
export function hoveredRow(rail: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof rail.ownerDocument.defaultView!.Element) || !rail.contains(target)) return;
  const line = target.closest("div:has(> a[data-coding-row])");
  const link = line?.querySelector<HTMLAnchorElement>(":scope > a[data-coding-row]:not([hidden])");
  const more = line?.querySelector<HTMLButtonElement>("button[data-coding-more]");
  const id = link?.dataset.codingRow;
  if (!id || !more || !line?.closest("[data-coding-places], [data-coding-pinned]")) return;
  return { id: id as WorkspaceId, more };
}

export function archiveItem(model: RailModel, id: WorkspaceId, levels: MenuLevels) {
  if (levels.sessions.kind !== "ready") return;
  const row = model.level(levels.sessions.value).sessions.find((row) => row.workspace === id);
  if (!row || row.kind !== "workspace" || row.presence.kind !== "present") return;
  if (row.presence.attention === "working") return;
  const menu = model.menus.menu(row, levels);
  if (menu.kind !== "ready") return;
  const item = menu.end.find((item) => item.id === "pi.coding.archive");
  return item?.kind === "run" ? item : undefined;
}
