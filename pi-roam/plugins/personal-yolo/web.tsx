import { Button, ButtonLink } from "@earendil-works/elanor-react";
import { defineFacet, PI_WORKSPACE, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ActionRow,
  BoltIcon,
  type Held,
  PageConnection,
  PiSettings,
  pageHold,
  plugin,
  RowNote,
  SwitchRow,
  useAction,
  useHeld,
  useLinks,
  useMe,
  usePageSlot,
  usePeople,
  useRegistry,
  useRolePlaces,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { useAllInviteLinks, useAllPeople } from "@earendil-works/pi-roam/v1/web/kit";
import { Fragment, useCallback, useEffect } from "react";
import { Mode, unchanged } from "./contract.ts";
import { yolo } from "./plugin.ts";
import styles from "./yolo.module.css";

const failures = plugin(yolo.name).pageSlot<SessionId[]>("failed-checks", { initial: [] });
const retries = plugin(yolo.name).pageSlot<Record<string, number>>("retries", { initial: {} });
const unconfirmedStop = plugin(yolo.name).pageSlot<boolean>("unconfirmed-stop", { initial: false });

export default defineFacet((_host, self) => {
  pageHold(self, Owner);
  self.contribute(PiSettings, [{ slot: "this-pi", order: 12, part: yolo.id("switch"), component: Settings }]);
});

function Settings() {
  return <Owner settings />;
}

// Roam links to Settings as a whole. Only a visit from our indicator should move focus.
let focusRequested = false;
function focusSwitch() {
  const control = document.querySelector<HTMLElement>("[data-personal-yolo-switch]");
  if (!control) return false;
  control.scrollIntoView({ block: "center" });
  control.focus({ preventScroll: true });
  return true;
}

function Owner({ settings = false }: { settings?: boolean }) {
  const me = useMe();
  const root = useWorkspace(PI_WORKSPACE, ["info"]);
  const pi = root.kind === "ready" ? root.held.data.info.workspace : undefined;
  const mode = useHeld(Mode, me?.kind === "person" && me.owner && pi ? { pi } : undefined, ["ledger", "stopFailed"]);
  const [unconfirmed, setUnconfirmed] = usePageSlot(unconfirmedStop);
  const off = mode.kind === "ready" && !mode.held.data.ledger.enabled && !mode.held.data.stopFailed;
  useEffect(() => {
    if (off && unconfirmed) setUnconfirmed(false);
  }, [off, unconfirmed, setUnconfirmed]);
  if (!pi || mode.kind !== "ready") return settings ? <RowNote>YOLO mode unavailable</RowNote> : null;
  return <Panel held={mode.held} pi={pi} settings={settings} />;
}

type Control = Held<typeof Mode, readonly ["ledger", "stopFailed"]>;

function Panel({ held, pi, settings }: { held: Control; pi: WorkspaceId; settings: boolean }) {
  const { enabled, entries } = held.data.ledger;
  const me = useMe();
  const [failed] = usePageSlot(failures);
  const [attempts, retry] = usePageSlot(retries);
  const links = useLinks();
  useEffect(() => {
    if (settings && focusRequested && focusSwitch()) focusRequested = false;
  }, [settings]);
  const { run, pending, error } = useAction(held);
  const connected = useRegistry(PageConnection) === "connected";
  const people = useAllPeople();
  const invites = useAllInviteLinks();
  const places = useRolePlaces(pi, {});
  const roles = usePeople(pi);
  const sources = [people, invites, places, roles];
  const loading = sources.some((s) => s.kind === "loading");
  const reason =
    !connected || loading
      ? "Checking access…"
      : people.kind !== "ready" || invites.kind !== "ready" || places.kind !== "ready" || roles.kind !== "ready"
        ? "Cannot verify access. Check Global sharing."
        : people.rows.length !== 1 || !people.rows[0]?.owner
          ? "Requires a single owner and no other people."
          : invites.rows.length
            ? "Revoke all open invite links before enabling YOLO."
            : "";
  const { plain } = held;
  const [unconfirmed, setUnconfirmed] = usePageSlot(unconfirmedStop);
  const stopFailed = enabled && (held.data.stopFailed || unconfirmed);
  const stop = useCallback(async () => {
    const result = await run((ctx) => plain.toggle({ enabled: false }, ctx));
    // A transport failure may never reach the server's stop handler.
    if (result.kind === "failed") setUnconfirmed(true);
  }, [plain, run, setUnconfirmed]);
  useEffect(() => {
    if (!settings && enabled && !stopFailed && connected && !loading && reason) void stop();
  }, [settings, enabled, stopFailed, connected, loading, reason, stop]);

  const tracked = entries.filter((e) => e.phase !== "excluded");
  const review = tracked.filter((e) => !enabled || e.phase !== "active");
  const sessions = new Map(
    places.kind === "ready"
      ? places.rows
          .filter((p) => p.kind === SessionWorkspace.name)
          .map((p) => [sessionOf(p.workspace), p.name] as const)
      : [],
  );
  const agents = new Map(
    roles.kind === "ready"
      ? roles.rows.flatMap((r) => (r.party.kind === "agent" ? [[r.party.session, r] as const] : []))
      : [],
  );
  const needsReview = stopFailed || review.length > 0 || failed.length > 0 || !!error;
  const status = stopFailed
    ? "Stop failed"
    : needsReview
      ? enabled
        ? "On · Review needed"
        : "Review needed"
      : enabled
        ? "On"
        : "Off";
  const blocked = !connected || (!enabled && (!!reason || !!review.length));
  const warning = "Give all session agents Global Admin. Roam makes shared sessions private, even after YOLO is off.";
  const toggle = () => (enabled ? void stop() : void run((ctx) => plain.toggle({ enabled: true }, ctx)));
  if (!settings) {
    const checks = new Set(enabled && !reason ? sessions.keys() : []);
    for (const entry of entries) {
      if (entry.phase === "excluded") checks.delete(entry.session);
      else checks.add(entry.session);
    }
    return (
      <>
        <TitleBarItem id={yolo.id("status")}>
          {!blocked && (
            <Button
              hierarchy="tertiary"
              semantic={stopFailed ? "negative" : "neutral"}
              className={stopFailed ? undefined : styles.status}
              aria-pressed={enabled}
              aria-busy={pending}
              title={enabled ? "Turn off YOLO" : warning}
              onClick={toggle}
            >
              <BoltIcon style={{ color: enabled ? "var(--semantic-color-icon-warning)" : "currentColor" }} />
              {stopFailed ? "YOLO · Retry stop" : enabled ? "YOLO · On" : "YOLO · Off"}
            </Button>
          )}
          {(blocked || needsReview) && (
            <ButtonLink
              hierarchy="tertiary"
              semantic={needsReview ? "negative" : "neutral"}
              className={needsReview ? undefined : styles.status}
              href={links.href({ kind: "workspace", workspace: pi }, { kind: "settings" })}
              title="Open YOLO settings"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                focusRequested = !focusSwitch();
                if (!focusRequested) event.preventDefault();
              }}
            >
              {blocked ? `YOLO · ${needsReview ? status : "Check access"}` : "Review"}
            </ButtonLink>
          )}
        </TitleBarItem>
        {connected &&
          !stopFailed &&
          (!enabled || !reason) &&
          places.kind === "ready" &&
          [...checks].map((session) => (
            <Watch
              key={`${session}:${attempts[session] ?? 0}`}
              held={held}
              session={session}
              present={sessions.has(session)}
              role={JSON.stringify(agents.get(session))}
            />
          ))}
      </>
    );
  }

  const manual = [...agents].filter(
    ([session, row]) => row.set === "admin" && !tracked.some((e) => e.session === session),
  );
  const label = (session: SessionId, name?: string) =>
    `${sessions.get(session) || name || "Session"} · ${session.slice(-8)}`;
  return (
    <>
      <SwitchRow
        Icon={BoltIcon}
        data={{ "data-personal-yolo-switch": "" }}
        label={`YOLO mode · ${status}`}
        checked={enabled}
        disabled={pending || blocked}
        description={
          stopFailed
            ? "Admin access may still be active. Retry before sharing this Pi."
            : !enabled && review.length
              ? "Review outstanding access below before turning YOLO back on."
              : reason ||
                (enabled
                  ? "Access persists when you close Roam. Avoid editing roles during grants or cleanup."
                  : warning)
        }
        onChange={toggle}
      />
      {stopFailed && (
        <ActionRow plain label="Retry stop" disabled={pending || !connected} onChoose={() => void stop()} />
      )}
      {error && <RowNote>{error}</RowNote>}
      {failed.map((session) => (
        <ActionRow
          key={session}
          plain
          label={`Access check failed for ${label(session)}. Retry`}
          disabled={!connected}
          onChoose={() => retry((prev) => ({ ...prev, [session]: (prev[session] ?? 0) + 1 }))}
        />
      ))}
      {review.map(({ session, name, phase, previous }) => {
        if (failed.includes(session)) return null;
        const title = label(session, name);
        if (places.kind !== "ready" || roles.kind !== "ready")
          return <RowNote key={session}>{title}: waiting for access details.</RowNote>;
        if (!sessions.has(session))
          return (
            <RowNote key={session}>
              {title}: unavailable. If archived, restore it, review access here, then archive it again.
            </RowNote>
          );
        const row = agents.get(session);
        if (phase === "interrupted" && !row)
          return (
            <Fragment key={session}>
              <RowNote>
                {title}: an access change was interrupted. No Global role is visible. If you removed access, skip this
                session.
              </RowNote>
              <ActionRow
                plain
                label={enabled ? "Retry grant" : "Allow on next activation"}
                disabled={pending || !connected || stopFailed || (enabled && !!reason)}
                onChoose={() => void run((ctx) => plain.reconcile({ session, action: "retry" }, ctx))}
              />
              <ActionRow
                plain
                label="Skip this session"
                disabled={pending || !connected}
                onChoose={() => void run((ctx) => plain.reconcile({ session, action: "skip" }, ctx))}
              />
            </Fragment>
          );
        if (phase !== "review")
          return (
            <ActionRow
              key={session}
              plain
              label={`Recheck access for ${title}`}
              disabled={pending || !connected}
              onChoose={() => void run((ctx) => plain.reconcile({ session, action: "check" }, ctx))}
            />
          );
        const canRemove = row && me?.kind === "person" && unchanged(row, me.person, previous);
        return (
          <Fragment key={session}>
            <RowNote>
              <a className={styles.session} href={links.href({ kind: "workspace", workspace: session })}>
                {title}
              </a>
              :{" "}
              {canRemove
                ? "Check Global sharing before removing Admin. Manual changes may look identical."
                : "YOLO can’t safely remove this grant. Adjust access in Global sharing or keep it as manual."}
            </RowNote>
            {canRemove && (
              <ActionRow
                plain
                label="Remove YOLO access"
                disabled={pending || !connected}
                onChoose={() => void run((ctx) => plain.reconcile({ session, action: "remove" }, ctx))}
              />
            )}
            <ActionRow
              plain
              label="Keep as manual"
              disabled={pending || !connected}
              onChoose={() => void run((ctx) => plain.reconcile({ session, action: "keep" }, ctx))}
            />
          </Fragment>
        );
      })}
      {manual.length > 0 && (
        <RowNote>
          Other Global Admin access: {manual.map(([id, r]) => label(id, r.name)).join(", ")}. Review before sharing.
        </RowNote>
      )}
    </>
  );
}

// Observe permissions only. No message, model or tool waits on this component.
function Watch({
  held,
  session,
  present,
  role,
}: {
  held: Control;
  session: SessionId;
  present: boolean;
  role: string | undefined;
}) {
  const workspace = useWorkspace(present ? session : undefined, ["info"]);
  const info = workspace.kind === "ready" ? workspace.held.data.info : undefined;
  const privacy = info?.present && info.private;
  const {
    plain,
    data: {
      ledger: { enabled },
    },
  } = held;
  const { overlap, error } = useAction(held);
  const [, setFailed] = usePageSlot(failures);
  const failed = !!error || (present && (workspace.kind === "failed" || workspace.kind === "unavailable"));
  useEffect(() => {
    if (!failed) return;
    setFailed((ids) => [...ids, session]);
    return () => setFailed((ids) => ids.filter((id) => id !== session));
  }, [failed, session, setFailed]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the server re-reads the role and switch on both changes.
  useEffect(() => {
    if (!present || privacy !== undefined) void overlap((ctx) => plain.reconcile({ session, action: "check" }, ctx));
  }, [session, present, privacy, role, enabled, overlap, plain]);
  return null;
}
