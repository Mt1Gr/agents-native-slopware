import type { WorkspaceId } from "@earendil-works/pi-roam/v1";

const rowSelector = "[data-mtgr-global], div:has(> a[data-coding-row])";

// Show only the session title in the floating preview.
function carry(link: HTMLAnchorElement, event: DragEvent) {
  const row = link.parentElement;
  if (!row) return;
  const doc = row.ownerDocument;
  const preview = doc.createElement("div");
  preview.inert = true;
  preview.setAttribute("aria-hidden", "true");
  preview.dataset.mtgrPreview = "";
  const title = doc.createElement("span");
  title.textContent = link.querySelector("[data-coding-row-name]")?.textContent ?? link.textContent;
  Object.assign(title.style, {
    display: "-webkit-box",
    webkitBoxOrient: "vertical",
    webkitLineClamp: "2",
    overflow: "hidden",
    overflowWrap: "anywhere",
    textWrap: "balance",
  });
  preview.append(title);
  Object.assign(preview.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: `${row.getBoundingClientRect().width}px`,
    pointerEvents: "none",
    font: "var(--semantic-typography-ui-label)",
    color: "var(--semantic-color-text-primary)",
    paddingBlock: "var(--semantic-dimension-space-control-padding-block-small)",
    borderRadius: "var(--semantic-dimension-radius-small)",
    zIndex: "var(--semantic-number-layer-overlay)",
    paddingInline: "var(--semantic-dimension-space-control-padding-inline-small)",
    background: "var(--semantic-color-background-surface)",
    boxShadow: "var(--semantic-shadow-popup)",
    outline: "var(--semantic-dimension-border-width-small) solid var(--semantic-color-border-primary)",
  });
  doc.body.append(preview);
  const { width, height } = preview.getBoundingClientRect();
  const opacity = row.style.opacity;
  row.style.opacity = "0.35";
  // Chromium falls back to its title-and-URL badge for a detached canvas.
  const blank = doc.createElement("canvas");
  blank.width = blank.height = 1;
  Object.assign(blank.style, { position: "fixed", top: "0", left: "0", pointerEvents: "none" });
  doc.body.append(blank);
  event.dataTransfer?.setDragImage(blank, 0, 0);
  function follow(e: DragEvent) {
    const x = e.clientX + 12 + width <= doc.documentElement.clientWidth ? e.clientX + 12 : e.clientX - width - 12;
    // Keep the whole destination readable even when entering at its top edge.
    const line = e.target instanceof Element ? e.target.closest<HTMLElement>(rowSelector) : null;
    const target =
      line?.dataset.mtgrGlobal || line?.closest("[data-coding-item]")?.getAttribute("data-coding-item-of") === "place"
        ? line.getBoundingClientRect()
        : null;
    const below = Math.max(e.clientY + 10, target ? target.bottom + 4 : 0);
    const above = Math.min(e.clientY - 10, target ? target.top - 4 : Infinity);
    const y = below + height <= doc.documentElement.clientHeight ? below : above - height;
    preview.style.transform = `translate(${Math.max(0, x)}px, ${Math.max(0, y)}px)`;
    preview.style.visibility = "visible";
  }
  function leave(e: DragEvent) {
    if (!e.relatedTarget) preview.style.visibility = "hidden";
  }
  follow(event);
  doc.addEventListener("dragenter", follow, true);
  doc.addEventListener("dragover", follow, true);
  doc.addEventListener("dragleave", leave, true);
  return () => {
    doc.removeEventListener("dragenter", follow, true);
    doc.removeEventListener("dragover", follow, true);
    doc.removeEventListener("dragleave", leave, true);
    blank.remove();
    preview.remove();
    row.style.opacity = opacity;
  };
}

// Follow Roam's own link drag. Never infer a session from a dropped URL or mention.
export function listen(
  rail: HTMLElement,
  dragging: (link?: HTMLAnchorElement) => void,
  pinnedParent: (link: HTMLAnchorElement) => WorkspaceId | undefined,
  move: (session: WorkspaceId, destination: WorkspaceId) => void,
) {
  const doc = rail.ownerDocument;
  let source: HTMLAnchorElement | undefined;
  let release: (() => void) | undefined;
  let marked: HTMLElement | undefined;
  let shadow = "";
  function mark(row?: HTMLElement) {
    if (marked === row) return;
    if (marked) marked.style.boxShadow = shadow;
    marked = row;
    if (row) {
      shadow = row.style.boxShadow;
      row.style.boxShadow =
        "inset 0 0 0 var(--semantic-dimension-border-width-medium) var(--semantic-color-focus-halo, Highlight)";
    }
  }
  // A row removed by another tab no longer bubbles dragend to the document.
  const removed = new MutationObserver(() => {
    if (source && !rail.contains(source)) clear();
  });
  function clear() {
    removed.disconnect();
    release?.();
    release = undefined;
    if (source) dragging();
    source = undefined;
    mark();
  }
  function start(event: DragEvent) {
    clear();
    if (
      !rail.closest('[data-coding-app="desktop"]') ||
      !(event.target instanceof Element) ||
      !rail.contains(event.target) ||
      !event.dataTransfer
    )
      return;
    const link = event.target.closest<HTMLAnchorElement>("a[data-coding-row]");
    if (!link?.closest('[data-coding-item-of="session"], [data-coding-pinned-item]')) return;
    // Chrome opens Split View at the window edge for link drags. Keep Roam's mention and plain-text URL.
    event.dataTransfer.clearData("text/uri-list");
    source = link;
    release = carry(link, event);
    removed.observe(rail, { childList: true, subtree: true });
    dragging(link);
    event.dataTransfer.effectAllowed = "copyMove";
  }
  function over(event: DragEvent) {
    if (!source || !rail.contains(source) || !event.dataTransfer) return clear();
    const line =
      event.target instanceof Element && rail.contains(event.target)
        ? event.target.closest<HTMLElement>(rowSelector)
        : null;
    const item = line?.closest<HTMLElement>("[data-coding-item]");
    const to =
      line?.dataset.mtgrGlobal ?? (item?.dataset.codingItemOf === "place" ? item.dataset.codingItem : undefined);
    const parent = source.closest<HTMLElement>("[data-coding-level]")?.dataset.codingLevel ?? pinnedParent(source);
    if (!line || !to || to === parent) return mark();
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    mark(line);
    if (event.type === "drop") move(source.dataset.codingRow as WorkspaceId, to as WorkspaceId);
  }
  function leave(event: DragEvent) {
    if (!(event.relatedTarget instanceof Node && marked?.contains(event.relatedTarget))) mark();
  }
  doc.addEventListener("dragstart", start);
  // Chromium can release directly after dragenter, before the first dragover.
  rail.addEventListener("dragenter", over);
  rail.addEventListener("dragover", over);
  rail.addEventListener("dragleave", leave);
  rail.addEventListener("drop", over);
  doc.addEventListener("drop", clear);
  doc.addEventListener("dragend", clear, true);
  return () => {
    clear();
    doc.removeEventListener("dragstart", start);
    rail.removeEventListener("dragenter", over);
    rail.removeEventListener("dragover", over);
    rail.removeEventListener("dragleave", leave);
    rail.removeEventListener("drop", over);
    doc.removeEventListener("drop", clear);
    doc.removeEventListener("dragend", clear, true);
  };
}
