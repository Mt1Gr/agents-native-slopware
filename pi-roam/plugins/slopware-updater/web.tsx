import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
  CheckIcon,
  createPortal,
  DownloadIcon,
  type Held,
  pageHold,
  RefreshIcon,
  useAction,
  useHeld,
  useMe,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Updates } from "./contract.ts";
import styles from "./indicator.module.css";

const read = ["status"] as const;
export default defineFacet((_host, self) => pageHold(self, OwnerUpdates));

function OwnerUpdates() {
  const me = useMe();
  const hold = useHeld(Updates, me?.kind === "person" && me.owner ? {} : undefined, read);
  return hold.kind === "ready" ? <Indicator held={hold.held} /> : null;
}

function Indicator({ held }: { held: Held<typeof Updates, typeof read> }) {
  const { phase, target } = held.data.status;
  const { run, overlap } = useAction(held);
  useEffect(() => {
    const refresh = () => {
      // Reloading plugins can refresh the footer while Apply is still running.
      if (!document.hidden) void overlap((ctx) => held.plain.check({ manual: false }, ctx));
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [held.plain, overlap]);

  const [slot, setSlot] = useState<HTMLElement>();
  const [compact, setCompact] = useState(false);
  // Roam 1.10 has no additive footer slot. Preserve the stock controls and fail closed if the anchor changes.
  useEffect(() => {
    const mount = document.createElement("span");
    mount.style.display = "inline-flex";
    const place = () => {
      const inbox = document.querySelector("[data-coding-rail-foot] [data-coding-inbox-entry]");
      if (!inbox) mount.remove();
      else {
        if (mount.nextElementSibling !== inbox) inbox.before(mount);
        setCompact(!!inbox.parentElement?.querySelector('[data-coding-rail-collapse][aria-expanded="false"]'));
      }
    };
    place();
    setSlot(mount);
    const observer = new MutationObserver(() => {
      if (!mount.isConnected || !mount.nextElementSibling?.hasAttribute("data-coding-inbox-entry")) place();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mount.remove();
    };
  }, []);
  if (!slot) return null;
  const spinning = phase === "checking" || phase === "updating";
  const success = phase === "checked" || phase === "updated";
  const label = {
    idle: "Check for updates",
    checking: "Checking for updates…",
    checked: "No update available",
    available: "Update available",
    updating: "Updating…",
    updated: "Updated",
    retry: target ? "Retry update" : "Retry check",
  }[phase];
  return createPortal(
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <IconButton
            density="compact"
            aria-label={label}
            disabled={spinning || success}
            onClick={() =>
              void run((ctx) => (target ? held.plain.apply({ target }, ctx) : held.plain.check({ manual: true }, ctx)))
            }
          />
        }
      >
        <span className={styles.glyph} data-phase={phase} aria-hidden="true">
          {success ? <CheckIcon /> : spinning || phase === "retry" ? <RefreshIcon /> : <DownloadIcon />}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side={compact ? "inline-end" : "top"}>
          <Tooltip.Popup>{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>,
    slot,
  );
}
