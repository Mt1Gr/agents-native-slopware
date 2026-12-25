import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { createPortal, type Held, pageHold, useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Updates } from "./contract.ts";

const read = [] as const;
export default defineFacet((_host, self) => pageHold(self, OwnerUpdates));

function OwnerUpdates() {
  const me = useMe();
  const hold = useHeld(Updates, me?.kind === "person" && me.owner ? {} : undefined, read);
  return hold.kind === "ready" ? <Indicator held={hold.held} /> : null;
}

function Indicator({ held }: { held: Held<typeof Updates, typeof read> }) {
  const [offer, setOffer] = useState<{current: string; target: string}>();
  const { run } = useAction(held);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      if (document.hidden) return;
      const result = await run(ctx => held.plain.check({}, ctx));
      if (live && result.kind !== "busy") setOffer(result.kind === "done" ? result.value : undefined);
    };
    void refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [held, run]);

  const available = !!offer?.target;
  const [slot, setSlot] = useState<HTMLElement>();
  // Roam 1.10 has no additive footer slot. Preserve the stock controls and fail closed if the anchor changes.
  useEffect(() => {
    if (!available) return;
    const mount = document.createElement("span");
    mount.style.display = "inline-flex";
    const place = () => {
      const inbox = document.querySelector("[data-coding-rail-foot] [data-coding-inbox-entry]");
      if (!inbox) mount.remove();
      else if (mount.nextElementSibling !== inbox) inbox.before(mount);
    };
    place();
    setSlot(mount);
    const observer = new MutationObserver(() => { if (!mount.isConnected || !mount.nextElementSibling?.hasAttribute('data-coding-inbox-entry')) place(); });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { observer.disconnect(); mount.remove(); };
  }, [available]);
  if (!slot || !offer?.target) return null;
  const label = `Update Slopware to ${offer.target.slice(0,7)}`;
  async function update(target: string, current: string) {
    if (!window.confirm(`Update Slopware?\n\n${current.slice(0,7)} → ${target.slice(0,7)}\nUpdate the installed checkout and install or refresh Skill Picker for everyone on this Pi. Disabled plugins stay off.`)) return;
    setBusy(true);
    const result = await run(ctx => held.plain.apply({target}, ctx));
    setBusy(false);
    if (result.kind !== "done" || !result.value.merged) window.alert("Update not confirmed. Check the installed checkout and try again.");
    else if (!result.value.ok) window.alert("Checkout updated, but Skill Picker did not finish updating. Check Plugins or rerun the Roam installer.");
    setOffer(undefined);
  }
  return createPortal(<IconButton density="compact" aria-label={label} title={label} disabled={busy}
    onClick={() => void update(offer.target, offer.current)}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="light-dark(#08794b, #57dfaa)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9.5"/><path d="M12 7v10m-4-4 4 4 4-4"/>
    </svg>
  </IconButton>, slot);
}
