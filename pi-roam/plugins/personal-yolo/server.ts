import {
  AllPeople,
  bool,
  type Ctx,
  defineFacet,
  InviteLinks,
  int,
  isChordError,
  method,
  NO_THING,
  obj,
  PI_WORKSPACE,
  type PiRoamPrincipal,
  RolePlaces,
  SessionId,
  ShareList,
  type Static,
  Workspace,
  withTicks,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Entry, Ledger, Mode, unchanged } from "./contract.ts";
import { yolo } from "./plugin.ts";

const journal = yolo.document("ledger", {
  schema: Ledger,
  version: 2,
  migrate: (old) => old as Static<typeof Ledger>,
  persist: true,
  initial: () => ({ enabled: false, entries: [] }),
  checkpointWhen: () => true,
});
const Store = yolo.local("store", {
  version: 1,
  params: {},
  members: {
    ledger: Ledger,
    stopFailed: bool(),
    toggle: method(obj({ enabled: bool(), generation: int() })),
    record: method(Entry),
    clear: method(obj({ session: SessionId })),
  },
});

export default defineFacet((host) => {
  // A stop on any owner page supersedes every invite scan already in progress.
  let generation = 0;
  host.serve(Store, (_params, self) => {
    const ledger = self.document(journal);
    const stopFailed = self.writable(false);
    return {
      ledger,
      stopFailed: self.derive([stopFailed], ([failed]) => failed),
      toggle: async ({ enabled, generation: request }, ctx) => {
        try {
          await self.tx(async (tx) => {
            const draft = await tx.draft(ledger);
            if (enabled && (generation !== request || stopFailed.value))
              throw Error("YOLO activation cancelled by stop");
            if (enabled && !draft.enabled && draft.entries.some((e) => e.phase !== "excluded"))
              throw Error("Review access first");
            if (enabled && !draft.enabled) draft.entries = [];
            draft.enabled = enabled;
          }, ctx);
          if (!enabled) stopFailed.set(false);
          return null;
        } catch (error) {
          if (!enabled && ledger.value.enabled) stopFailed.set(true);
          throw error;
        }
      },
      clear: ({ session }, ctx) =>
        self.tx(async (tx) => {
          const draft = await tx.draft(ledger);
          draft.entries = draft.entries.filter((e) => e.session !== session);
          return null;
        }, ctx),
      record: (entry, ctx) =>
        self.tx(async (tx) => {
          const draft = await tx.draft(ledger);
          if (entry.phase === "granting" && !draft.enabled) throw Error("YOLO stopped");
          const index = draft.entries.findIndex((e) => e.session === entry.session);
          if (index < 0) draft.entries.push(entry);
          else draft.entries[index] = entry;
          return null;
        }, ctx),
    };
  });

  // One server facet for every owner tab and device. Only serialize writes for the same session.
  const busy = new Map<SessionId, Promise<unknown>>();
  host.serve(
    Mode,
    ({ pi }, principal, _admitted, self) => {
      if (principal.kind !== "person") throw Error("Requires an owner");
      const owner = principal.person;
      const store = self.get(Store, {});
      const root = self.get(Workspace, { workspace: PI_WORKSPACE });
      const people = self.get(AllPeople, {}).list;
      const roles = self.get(ShareList, { workspace: pi, thing: NO_THING }).list;
      const places = self.get(RolePlaces, { under: pi, kind: "", containers: false, makes: "", activity: false }).list;
      const personal = () =>
        people.value.rows.length === 1 && people.value.rows[0]?.owner && people.value.rows[0].person === owner;
      const stop = (ctx: Ctx<PiRoamPrincipal>) => store.toggle({ enabled: false, generation: ++generation }, ctx);
      self.on(people, async (_, ctx) => {
        if (!personal()) await stop(ctx);
      });
      // This set dies with the live role subscription. Identical re-grants after a gap need an owner decision.
      const observed = new Set<SessionId>();
      self.on(places, ({ value }) => {
        for (const session of observed) {
          if (!value.rows.some((p) => p.workspace === session)) observed.delete(session);
        }
      });
      const role = (session: SessionId) =>
        roles.value.rows.find((r) => r.party.kind === "agent" && r.party.session === session);
      self.on(roles, () => {
        for (const session of observed) {
          const row = role(session);
          const entry = store.ledger.value.entries.find((e) => e.session === session);
          if (!row || !unchanged(row, owner, entry?.previous)) observed.delete(session);
        }
      });

      async function reconcile(
        session: SessionId,
        action: "check" | "keep" | "remove" | "retry" | "skip",
        ctx: Ctx<PiRoamPrincipal>,
      ) {
        const entry = store.ledger.value.entries.find((e) => e.session === session);
        if (entry?.phase === "excluded") return;
        if ((action === "retry" || action === "skip") && entry?.phase !== "interrupted") return;
        if ((action === "remove" || action === "keep") && entry?.phase !== "review") return;
        const share = withTicks(root, "share");
        if (!share || root.info.value.workspace !== pi) throw Error("Global Share unavailable");
        const place = () => places.value.rows.find((p) => p.workspace === session && p.kind === SessionWorkspace.name);
        const name = place()?.name || entry?.name || session;
        let previous = entry?.previous;
        const record = (phase: Entry["phase"]) =>
          store.record({ session, name, phase, ...(previous && { previous }) }, ctx);
        if (!place()) {
          if (entry?.phase === "granting" || entry?.phase === "removing") await record("interrupted");
          else if (entry && entry.phase !== "review" && entry.phase !== "interrupted") await record("review");
          return;
        }
        const workspace = await ctx.get(Workspace, { workspace: session });
        const eligible = () => {
          const info = workspace.info.value;
          return (
            store.ledger.value.enabled &&
            !store.stopFailed.value &&
            personal() &&
            place() &&
            info.present &&
            info.kind === SessionWorkspace.name
          );
        };
        const party = { kind: "agent", session } as const;
        const owned = () => {
          const row = role(session);
          return row && unchanged(row, owner, previous);
        };
        // A missing row after a crash cannot distinguish cleanup from a manual removal.
        if (entry?.phase === "granting" || entry?.phase === "removing" || entry?.phase === "interrupted") {
          const current = role(session);
          if (current) return record(current.set === "admin" ? "review" : "excluded");
          if (action === "skip") return record("excluded");
          if (action !== "retry") {
            if (entry.phase !== "interrupted") await record("interrupted");
            return;
          }
          if (!store.ledger.value.enabled) return store.clear({ session }, ctx);
          if (!eligible()) throw Error("Cannot grant access to this session now");
        }
        if (!entry || action === "retry") {
          if (!eligible()) return;
          // A temporary elevation alone expires. Keep watching for its removal.
          const current = role(session);
          if (current?.elevation) return;
          if (current?.set === "admin") return record("excluded");
          previous = current?.set;
          await record("granting");
          const changed = role(session);
          if (changed?.elevation) return store.clear({ session }, ctx);
          if (changed?.set !== previous) return record("excluded");
          if (!eligible()) return store.clear({ session }, ctx);
          try {
            await share.setRole({ party, role: "admin" }, ctx);
          } catch (failure) {
            // A refused write never granted access. Keep the journal if the outcome is uncertain.
            if (isChordError(failure, "invalid") || isChordError(failure, "forbidden"))
              await store.clear({ session }, ctx);
            throw failure;
          }
          if (!owned() || !place()) return record("review");
          observed.add(session);
          await record("active");
          // The owner may have stopped while setRole was in flight.
        }
        if (!place()) return record("review");
        if (action === "keep" || !role(session) || role(session)?.set !== "admin") return record("excluded");
        const removable = () => owned() && (action === "remove" || observed.has(session));
        if (!removable()) {
          if (action === "remove") throw Error("Admin access changed. Review it in Global sharing.");
          if (entry?.phase !== "review") await record("review");
          return;
        }
        if (action !== "remove" && eligible()) return;
        await record("removing");
        if (!place() || !removable()) return record("review");
        if (previous) await share.setRole({ party, role: previous }, ctx);
        else await share.unsetRole({ party }, ctx);
        if (!place() || role(session)?.set !== previous) return record("review");
        if (action === "remove") return record("excluded");
        await store.clear({ session }, ctx);
      }

      return {
        ledger: store.ledger,
        stopFailed: store.stopFailed,
        toggle: async ({ enabled }, ctx) => {
          if (!enabled) return stop(ctx);
          const request = generation;
          // The web kit watches all invites together. The public server API exposes them per workspace.
          if (!personal() || root.info.value.workspace !== pi) throw Error("Requires a personal Pi");
          for (const { workspace } of places.value.rows) {
            const links = await ctx.get(InviteLinks, { workspace });
            const current = await links.list.watch(ctx);
            try {
              if (
                current.value.rows.some(
                  (link) => link.expiresAt > Date.now() && (link.uses === "unlimited" || link.used < link.uses),
                )
              )
                throw Error("Revoke all invite links first");
            } finally {
              await current.stop();
              links.release();
            }
          }
          if (!personal()) throw Error("Requires a personal Pi");
          return store.toggle({ enabled, generation: request }, ctx);
        },
        reconcile: async ({ session, action }, ctx) => {
          const previous = busy.get(session);
          const work = async () => {
            await previous?.catch(() => undefined);
            await reconcile(session, action, ctx);
          };
          const operation = work();
          busy.set(session, operation);
          try {
            await operation;
          } finally {
            if (busy.get(session) === operation) busy.delete(session);
          }
          return null;
        },
      };
    },
    { admit: admitOwner },
  );
});
