import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Pi, PI_WORKSPACE, Translations, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ArrowUpwardIcon,
  ConfirmSheet,
  useAction,
  useHost,
  useMessages,
  useNames,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenu, useMove, useMoveRead } from "@earendil-works/pi-roam/v1/web/kit";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { drag } from "./plugin.ts";
import { listen } from "./rail.ts";

const messages = drag.messages({ en: { moveTo: (name: string) => `Move to ${name}` } });
const infoRead = ["info"] as const;

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(CodingRailSections, [{ slot: "header", part: drag.id("drop"), order: 3, component: SessionDrag }]);
});

type Drop = {
  moving: "workspace";
  kind: typeof SessionWorkspace.name;
  workspace: WorkspaceId;
  parent: WorkspaceId;
  to: WorkspaceId;
  name: string;
  destination: string;
};

// Each drop owns its preview and action. A live preview can change again after commit.
function SessionMove({ drop, finish }: { drop: Drop; finish: () => void }) {
  const mover = useMove(drop);
  const read = useMoveRead(drop, drop.to);
  const action = useAction(mover.owner);
  const menu = useRegistry(CommandMenu);
  const [confirm, setConfirm] = useState<() => Promise<void>>();
  const started = useRef(false);
  useEffect(() => {
    if (started.current || read.kind === "loading") return;
    started.current = true;
    if (read.kind !== "ready") {
      menu?.failed(
        "Move",
        read.kind === "failed" ? read.error : (read.why ?? "You don't have permission to move this session."),
      );
      return finish();
    }
    const move = async () => {
      let moved = false;
      const result = await action.run(async (ctx) => {
        await mover.move(drop.to, ctx);
        moved = true;
        for (const offer of read.offers) if (offer.byDefault) await offer.run(ctx);
      });
      if (result.kind === "failed")
        menu?.failed("Move", moved ? `Session moved, but a move option failed: ${result.error}` : result.error);
    };
    if (read.takesNothing) void move().then(finish);
    else setConfirm(() => move);
  }, [action, drop, finish, menu, mover, read]);
  return confirm ? (
    <ConfirmSheet
      title={`Move “${drop.name}” to “${drop.destination}”?`}
      text="This will remove inherited access or resources. Cancel and use ⋯ → Move for details."
      act="Move anyway"
      onConfirm={confirm}
      onClose={finish}
    />
  ) : null;
}

function SessionDrag() {
  const anchor = useRef<HTMLSpanElement>(null);
  const [link, dragging] = useState<HTMLAnchorElement>();
  const names = useNames();
  const { t } = useMessages(messages);
  const pi = useWorkspace(PI_WORKSPACE, infoRead);
  const global = pi.kind === "ready" ? pi.held.data.info : undefined;
  // Pinned rows live outside the tree. Read their real parent before offering Global.
  const level = link?.closest<HTMLElement>("[data-coding-level]")?.dataset.codingLevel;
  const pinned = useWorkspace(level ? undefined : (link?.dataset.codingRow as WorkspaceId | undefined), infoRead);
  const parent = level ?? (pinned.kind === "ready" ? pinned.held.data.info.parent : undefined);
  const pinnedParent = useEffectEvent((source: HTMLAnchorElement) =>
    source === link && pinned.kind === "ready" ? (pinned.held.data.info.parent ?? undefined) : undefined,
  );
  const search =
    link && parent && global?.present && parent !== global.workspace
      ? anchor.current?.closest("[data-coding-rail-actions]")?.querySelector<HTMLElement>("[data-command-menu-button]")
      : undefined;
  useLayoutEffect(() => {
    const header = search?.closest<HTMLElement>("[data-coding-rail-actions]");
    if (!search || !header) return;
    const display = search.style.display;
    const margin = header.style.marginBlockStart;
    search.style.display = "none";
    header.style.marginBlockStart = "calc(-1 * var(--semantic-dimension-space-gap-x-small))";
    return () => {
      search.style.display = display;
      header.style.marginBlockStart = margin;
    };
  }, [search]);
  const host = useHost();
  const action = useAction();
  const menu = useRegistry(CommandMenu);
  const [moves, setMoves] = useState<Drop[]>([]);
  const pending = useRef(new Set<WorkspaceId>());
  const move = useEffectEvent(async (workspace: WorkspaceId, to: WorkspaceId) => {
    // A folder change runs after the parent changes. Don't race it with another move of this session.
    if (pending.current.has(workspace)) {
      menu?.failed("Move", "This session is still moving. Try again when it finishes.");
      return;
    }
    pending.current.add(workspace);
    const result = await action.overlap(async (ctx) => {
      async function infoOf(id: WorkspaceId) {
        const ref = await host.get(Workspace, { workspace: id }, ctx);
        try {
          return ref.info.value;
        } finally {
          ref.release();
        }
      }
      const info = await infoOf(workspace);
      if (!info.present || info.kind !== SessionWorkspace.name || !info.parent || info.parent === to) return;
      const parent = info.parent;
      const target = await infoOf(to);
      if (!target.present || (target.kind !== Project.name && target.kind !== Pi.name)) return;
      const drop: Drop = {
        moving: "workspace",
        kind: SessionWorkspace.name,
        workspace,
        parent,
        to,
        name: info.name,
        destination: names.place(target.kind, target.name),
      };
      return drop;
    });
    if (result.kind === "done" && result.value) {
      const drop = result.value;
      setMoves((current) => [...current, drop]);
      return;
    }
    pending.current.delete(workspace);
    if (result.kind === "failed") menu?.failed("Move", result.error);
  });
  useEffect(() => {
    const rail = anchor.current?.closest<HTMLElement>("[data-coding-rail]");
    if (rail) return listen(rail, dragging, pinnedParent, move);
  }, []);
  return (
    <>
      <span hidden ref={anchor} />
      {moves.map((drop) => (
        <SessionMove
          key={drop.workspace}
          drop={drop}
          finish={() => {
            pending.current.delete(drop.workspace);
            setMoves((current) => current.filter((item) => item !== drop));
          }}
        />
      ))}
      {search && global && (
        <Button
          hierarchy="tertiary"
          iconStart={<ArrowUpwardIcon />}
          tabIndex={-1}
          data-mtgr-global={global.workspace}
          style={{
            // Use the top inset and header gap without shifting the session tree.
            minBlockSize:
              "calc(var(--semantic-dimension-size-medium) + var(--semantic-dimension-space-gap-small) + var(--semantic-dimension-space-gap-x-small))",
            marginBlockEnd: "calc(-1 * var(--semantic-dimension-space-gap-small))",
            background: "var(--semantic-color-background-fill-secondary-information)",
            color: "var(--semantic-color-text-on-secondary-fill-information)",
            outline: "var(--semantic-dimension-border-width-small) dashed var(--semantic-color-border-information)",
            outlineOffset: "calc(-1 * var(--semantic-dimension-border-width-small))",
          }}
        >
          {t("moveTo", names.place(global.kind, global.name))}
        </Button>
      )}
    </>
  );
}
