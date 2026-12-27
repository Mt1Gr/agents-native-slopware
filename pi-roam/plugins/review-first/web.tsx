import { defineFacet } from "@earendil-works/pi-roam/v1";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useRef } from "react";
import styles from "./order.module.css";
import { review } from "./plugin.ts";

// Scope the ordering to this rail while the plugin is mounted, without replacing RailView.
function ReviewFirst() {
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const rail = anchor.current?.closest<HTMLElement>("[data-coding-rail]");
    if (!rail) return;
    // Roam's nextOf uses activity order. Only correct its focus handoff if the
    // menu's row actually disappeared and focus returned to a session link.
    const session = '[data-coding-item-of="session"]';
    let deleting: Element | null | undefined;
    let pending: { row: Element; next: Element; list: Element } | undefined;
    let reading: MutationObserver | undefined;
    const stopReading = () => {
      reading?.disconnect();
      reading = undefined;
    };
    const clear = () => {
      deleting = undefined;
      pending = undefined;
      stopReading();
    };
    const remember = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[data-coding-row]");
      if (link) stopReading();
      const item = link?.closest(session);
      const unread = '[data-session-mark="unread"]';
      if (link && item && rail.contains(item) && item.querySelector(unread)) {
        // Reading the answer drops this row back into activity order after navigation.
        const sidebar = rail.closest("[data-coding-sidebar]");
        reading = new MutationObserver(() => {
          // Roam keeps the collapsed rail mounted with content-visibility: hidden.
          if (item.querySelector(unread) || sidebar?.hasAttribute("data-collapsed")) return;
          stopReading();
          if (link.matches('[aria-current="page"]')) item.scrollIntoView({ block: "nearest" });
        });
        reading.observe(item, { childList: true, subtree: true, attributeFilter: ["data-session-mark"] });
        if (sidebar) reading.observe(sidebar, { attributeFilter: ["data-collapsed"] });
        return;
      }
      const action = event.target.closest("[data-coding-action]")?.getAttribute("data-coding-action");
      // Siblings can change order while Delete is open. Resolve the neighbour only on confirmation.
      const confirm = event.target.closest("[data-coding-confirm] [data-things-confirm-go]");
      if (!confirm && action !== "pi.coding.archive" && action !== "pi.coding.remove") return;
      const row = confirm
        ? deleting
        : rail
            .querySelector('[data-coding-more][aria-expanded="true"], [data-popup-open]:has(> a[data-coding-row])')
            ?.closest(session);
      clear();
      if (action === "pi.coding.remove") {
        deleting = row;
        return;
      }
      const list = row?.parentElement;
      if (!row || !list) return;
      const rows = [...list.querySelectorAll(`:scope > ${session}`)].sort(
        (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      );
      const index = rows.indexOf(row);
      const next = rows[index + 1] ?? rows[index - 1];
      if (next) pending = { row, next, list };
    };
    const restore = (event: FocusEvent) => {
      deleting = undefined;
      if (!pending) return;
      const { row, next, list } = pending;
      clear();
      const link = event.target;
      if (
        row.isConnected ||
        next.parentElement !== list ||
        !(link instanceof Element) ||
        !link.matches("a[data-coding-row]")
      )
        return;
      // Roam includes pins from this project when it picks a neighbour by time.
      if (link.closest(session)?.parentElement === list || link.closest("[data-coding-pinned-item]")) {
        next.querySelector<HTMLAnchorElement>("a[data-coding-row]")?.focus();
      }
    };
    // Elanor renders the action menu in a portal outside the rail.
    document.addEventListener("click", remember, true);
    rail.addEventListener("focusin", restore);
    rail.addEventListener("pointerdown", clear);
    rail.addEventListener("keydown", clear);
    rail.addEventListener("wheel", stopReading);
    return () => {
      document.removeEventListener("click", remember, true);
      rail.removeEventListener("focusin", restore);
      rail.removeEventListener("pointerdown", clear);
      rail.removeEventListener("keydown", clear);
      rail.removeEventListener("wheel", stopReading);
      stopReading();
    };
  }, []);
  return <span hidden ref={anchor} className={styles.enabled} />;
}

export default defineFacet((_host, self) => {
  self.contribute(CodingRailSections, [
    { slot: "header", part: review.id("order"), order: 70, component: ReviewFirst },
  ]);
});
