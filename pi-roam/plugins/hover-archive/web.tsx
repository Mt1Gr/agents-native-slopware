import { IconButton, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ArchiveIcon,
  createPortal,
  useAction,
  useMessageText,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections, type RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenu } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useRef, useState } from "react";
import { archive } from "./plugin.ts";
import { archiveItem, hoveredRow } from "./rail.ts";

export default defineFacet((_host, self) => {
  self.contribute(CodingRailSections, [
    { slot: "header", part: archive.id("hover"), order: 50, component: HoverArchive },
  ]);
});

function HoverArchive({ model }: { model: RailModel }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [row, setRow] = useState<ReturnType<typeof hoveredRow>>();
  useEffect(() => {
    const rail = anchor.current?.closest<HTMLElement>("[data-coding-rail]");
    if (!rail) return;
    const desktop = window.matchMedia("(hover: hover) and (width >= 48rem)");
    const over = (event: PointerEvent) => {
      if (!desktop.matches || event.pointerType === "touch") return;
      const next = hoveredRow(rail, event.target);
      setRow((old) => (old?.more === next?.more && old?.id === next?.id ? old : next));
    };
    const clear = () => setRow(undefined);
    rail.addEventListener("pointerover", over);
    rail.addEventListener("pointerleave", clear);
    desktop.addEventListener("change", clear);
    return () => {
      rail.removeEventListener("pointerover", over);
      rail.removeEventListener("pointerleave", clear);
      desktop.removeEventListener("change", clear);
    };
  }, []);
  return (
    <>
      <span hidden ref={anchor} />
      {row && <SessionButton key={row.id} model={model} {...row} />}
    </>
  );
}

const infoRead = ["info"] as const;
function SessionButton({ id, more, model }: { id: WorkspaceId; more: HTMLButtonElement; model: RailModel }) {
  const hold = useWorkspace(id, infoRead);
  const info = hold.kind === "ready" ? hold.held.data.info : undefined;
  const above = info?.kind === SessionWorkspace.name ? (info.parent ?? undefined) : undefined;
  const own = model.source.useFacts(above ? id : undefined);
  const parent = model.source.useFacts(above);
  const sessions = model.source.useLevel(above, above ? [above] : []);
  const item = above && archiveItem(model, id, { own, parent, sessions });
  const action = useAction();
  const menu = useRegistry(CommandMenu);
  const text = useMessageText();
  const [slot] = useState(() => document.createElement("span"));
  const visible = !!item;
  useEffect(() => {
    if (!visible) return;
    slot.style.display = "inline-flex";
    more.before(slot);
    return () => slot.remove();
  }, [more, slot, visible]);
  if (!item || !info) return null;
  const label = text(item.title);
  return createPortal(
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <IconButton
            density="compact"
            hierarchy="tertiary"
            aria-label={`${label}: ${info.name}`}
            disabled={action.pending}
            onClick={async () => {
              const result = await action.run(item.run);
              if (result.kind === "failed") menu?.failed(label, result.error);
            }}
          />
        }
      >
        <ArchiveIcon />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top">
          <Tooltip.Popup>{label}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>,
    slot,
  );
}
