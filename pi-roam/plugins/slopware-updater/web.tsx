import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { createPortal, type Held, pageHold, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Updates } from "./contract.ts";

const read = ["status"] as const;
export default defineFacet((_host, self) => pageHold(self, OwnerUpdates));

function OwnerUpdates() {
  const me = useMe();
  const hold = useHeld(Updates, me?.kind === "person" && me.owner ? {} : undefined, read);
  return hold.kind === "ready" ? <Indicator held={hold.held} /> : null;
}

function Indicator({ held }: { held: Held<typeof Updates, typeof read> }) {
  const { phase, target } = held.data.status;
  const { run } = useAction(held);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void run((ctx) => held.plain.check({ manual: false }, ctx));
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [held.plain, run]);

  const [slot, setSlot] = useState<HTMLElement>();
  // Roam 1.10 has no additive footer slot. Preserve the stock controls and fail closed if the anchor changes.
  useEffect(() => {
    const mount = document.createElement("span");
    mount.style.display = "inline-flex";
    const place = () => {
      const inbox = document.querySelector("[data-coding-rail-foot] [data-coding-inbox-entry]");
      if (!inbox) mount.remove();
      else if (mount.nextElementSibling !== inbox) inbox.before(mount);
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
    <IconButton
      density="compact"
      aria-label={label}
      title={label}
      disabled={spinning || success}
      onClick={() =>
        void run((ctx) => (target ? held.plain.apply({ target }, ctx) : held.plain.check({ manual: true }, ctx)))
      }
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="17"
        height="17"
        fill="none"
        color={
          phase === "idle"
            ? "currentColor"
            : phase === "retry"
              ? "light-dark(#a05a00, #f4b779)"
              : "light-dark(#08794b, #64e3af)"
        }
        stroke="currentColor"
        strokeWidth="1.85"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {(phase === "idle" || phase === "available") && (
          <>
            <path d="M11 3v12m-5-5 5 5 5-5M3 16v4h16v-4" />
            {phase === "available" && <circle cx="20" cy="4" r="3" fill="currentColor" stroke="none" />}
          </>
        )}
        {spinning && (
          <path d="M21 12a9 9 0 1 1-9-9">
            <animateTransform
              attributeName="transform"
              type="rotate"
              from="0 12 12"
              to="360 12 12"
              dur="0.85s"
              repeatCount="indefinite"
            />
          </path>
        )}
        {success && <path d="M4 12l5 5L20 6" />}
        {phase === "retry" && <path d="M20 5v6h-6M20 11a8 8 0 1 0-1 6" />}
      </svg>
    </IconButton>,
    slot,
  );
}
