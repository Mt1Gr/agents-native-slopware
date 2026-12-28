import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "@earendil-works/pi-roam/v1/testing/register";
import { warnIfSlow } from "../../../../test/slow.mts";

const {
  arr,
  BACKGROUND_CONTEXT: context,
  bool,
  defineFacet,
  method,
  NO_THING,
  obj,
  oneOf,
  PI_WORKSPACE,
  SessionId,
  ShareList,
  str,
  until,
  Workspace,
} = await import("@earendil-works/pi-roam/v1");
const { SessionWorkspace } = await import("@earendil-works/pi-roam/v1/sessions");
const { owner, person, testServer, thingsStore, within } = await import("@earendil-works/pi-roam/v1/testing");
const { Mode } = await import("../contract.ts");
const { yolo } = await import("../plugin.ts");

test("a v1 ledger keeps its enabled state and recorded grants after upgrade", async (t) => {
  warnIfSlow(t, 30);
  const entry = obj({
    session: SessionId,
    name: str(),
    phase: oneOf("granting", "interrupted", "active", "removing", "review", "excluded"),
  });
  const schema = obj({ enabled: bool(), entries: arr(entry) });
  const journal = yolo.document("ledger", {
    schema,
    version: 1,
    persist: true,
    initial: () => ({ enabled: false, entries: [] }),
  });
  const Seed = yolo.local("store", { version: 1, params: {}, members: { save: method(schema) } });
  const facet = defineFacet((host) => {
    host.serve(Seed, (_, self) => {
      const ledger = self.document(journal);
      return {
        save: (value, ctx) =>
          ledger.change((draft) => {
            draft.enabled = value.enabled;
            draft.entries = value.entries;
            return null;
          }, ctx),
      };
    });
  });
  const old = await testServer({ facets: [{ name: "mtgr.personal-yolo", facet }] }, context);
  let server = old;
  t.after(async () => {
    if (server !== old) await server.close(context);
    await old.close(context);
  });
  const me = await owner(old, context);
  const saved = { enabled: true, entries: [{ session: "legacy", name: "Notes", phase: "active" }] };
  await old.host.root(async (ctx) => (await ctx.get(Seed, {})).save(saved, ctx), context);
  await old.stop(context);

  server = await testServer(
    { dataDir: old.dataDir, plugins: [fileURLToPath(new URL("../", import.meta.url))] },
    context,
  );
  await (await server.client(me, context)).root(
    async (ctx) => {
      const root = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
      const mode = await ctx.get(Mode, { pi: root.info.value.workspace });
      assert.deepEqual(mode.ledger.value, saved);
    },
    within("load upgraded ledger", context),
  );
  assert.deepEqual(server.errors, []);
});

test("YOLO promotes shared and restricted agents; cleanup preserves manual and unverified roles", async (t) => {
  let server = await testServer({ plugins: [fileURLToPath(new URL("../", import.meta.url))] }, context);
  t.after(() => server.close(context));
  const me = await owner(server, context);
  const visit = async (fn) =>
    (await server.client(me, context)).root(async (ctx) => {
      const root = await ctx.get(Workspace, { workspace: PI_WORKSPACE });
      const pi = root.info.value.workspace;
      const mode = await ctx.get(Mode, { pi });
      const share = await ctx.get(ShareList, { workspace: pi, thing: NO_THING });
      const role = async (session) => {
        const list = await share.list.watch(ctx);
        try {
          return list.value.rows.find((r) => r.party.session === session)?.set;
        } finally {
          await list.stop();
        }
      };
      const check = (session, action = "check") => mode.reconcile({ session, action }, ctx);
      return fn({ root, ctx, mode, role, check });
    }, context);

  const saved = await visit(async ({ root, ctx, mode, role, check }) => {
    assert.equal(mode.ledger.value.enabled, false);
    const make = async (name, shared = false) =>
      (await root.makeWorkspace({ kind: SessionWorkspace.name, name, input: { shared } }, ctx)).workspace;
    const shared = await make("Shared", true);
    const manual = await make("Manual");
    const changed = await make("Downgraded");
    const removed = await make("Removed");
    const elevated = await make("Elevated");
    const active = await make("Active");
    const archived = await make("Archived");
    const assign = (session, role) => root.setRole({ party: { kind: "agent", session }, role }, ctx);
    await assign(manual, "admin");
    await assign(active, "editor");
    const target = await ctx.get(Workspace, { workspace: shared });
    const { invite } = await target.invite({ role: "viewer" }, ctx);
    await assert.rejects(mode.toggle({ enabled: true }, ctx));
    await target.revokeInvite({ invite, removePeople: false }, ctx);
    // A stop must win even if the earlier activation is still checking invites.
    const activation = mode.toggle({ enabled: true }, ctx);
    const [, stop] = await Promise.allSettled([activation, mode.toggle({ enabled: false }, ctx)]);
    assert.equal(stop.status, "fulfilled");
    assert.equal(mode.ledger.value.enabled, false);
    await mode.toggle({ enabled: true }, ctx);
    await Promise.all([
      ...[manual, shared, active, archived, changed, removed, elevated].map((s) => check(s)),
      visit((other) => other.check(active)),
    ]);
    assert.equal(await role(shared), "admin");
    assert.equal(target.info.value.private, true);
    assert.equal(await role(active), "admin");
    assert.equal(await role(changed), "admin");
    await assign(changed, "viewer");
    await check(changed);
    await check(changed);
    assert.equal(await role(changed), "viewer");
    await assign(removed, "none");
    await check(removed);
    const store = await thingsStore(server.host, context);
    const temporary = await make("Temporary Admin");
    const temporaryParty = { kind: "agent", session: temporary };
    const party = { kind: "agent", session: elevated };
    const workspace = root.info.value.workspace;
    await store.elevate(
      { workspace, party: temporaryParty, by: { kind: "plugin", plugin: "pi.testing" }, until: Date.now() + 60000 },
      context,
    );
    await check(temporary);
    await store.takeBack({ workspace, party: temporaryParty }, context);
    assert.equal(await role(temporary), undefined);
    await check(temporary);
    assert.equal(await role(temporary), "admin");
    await store.elevate(
      { workspace, party, by: { kind: "plugin", plugin: "pi.testing" }, until: Date.now() + 60000 },
      context,
    );
    await check(elevated);
    await assert.rejects(check(elevated, "remove"));
    assert.equal(await role(elevated), "admin");
    await store.takeBack({ workspace, party }, context);
    await check(elevated, "remove");
    assert.equal(await role(elevated), undefined);
    await root.archiveWorkspace({ workspace: archived, archived: true }, ctx);
    await mode.toggle({ enabled: false }, ctx);
    for (const session of [active, manual, archived, changed, temporary, shared]) await check(session);
    assert.equal(await role(temporary), undefined);
    assert.equal(await role(active), "editor");
    assert.equal(await role(shared), undefined);
    assert.equal(target.info.value.private, true);
    assert.equal(await role(manual), "admin");
    assert.equal(await role(changed), "viewer");
    await assert.rejects(mode.toggle({ enabled: true }, ctx));
    await root.archiveWorkspace({ workspace: archived, archived: false }, ctx);
    assert.equal(await role(archived), "admin");
    await check(archived, "skip");
    await assert.rejects(mode.toggle({ enabled: true }, ctx));
    await check(archived, "remove");
    assert.equal(await role(archived), undefined);
    await mode.toggle({ enabled: true }, ctx);
    await check(archived);
    assert.equal(await role(archived), "admin");
    await check(active);
    assert.equal(await role(active), "admin");
    await check(removed);
    assert.equal(await role(removed), "admin");
    return { active, manual, shared };
  });

  server = await server.restart(context);
  const { active, manual, shared } = saved;
  const revoked = await visit(async ({ root, mode, ctx, role, check }) => {
    assert.equal(mode.ledger.value.enabled, true);
    const phase = (session) => mode.ledger.value.entries.find((entry) => entry.session === session)?.phase;
    assert.equal(phase(active), "active");
    assert.equal(phase(manual), undefined);
    assert.equal(phase(shared), undefined);
    assert.equal(await role(active), "admin");
    await mode.toggle({ enabled: false }, ctx);
    for (const entry of mode.ledger.value.entries) {
      if (entry.session === active) continue;
      await check(entry.session);
      await check(entry.session, "remove");
    }
    await check(active);
    assert.equal(phase(active), "review");
    assert.equal(await role(active), "admin");
    await check(active, "keep");
    assert.equal(await role(active), "admin");
    await mode.toggle({ enabled: true }, ctx);
    const { workspace: session } = await root.makeWorkspace(
      { kind: SessionWorkspace.name, name: "Share later", input: { shared: false } },
      ctx,
    );
    await check(session);
    assert.equal(await role(session), "admin");
    const target = await ctx.get(Workspace, { workspace: session });
    // Roam refuses to open a session with an external role. Sharing the Pi stops YOLO first.
    await assert.rejects(target.setPrivate({ private: false }, ctx), { code: "invalid", message: /stays Private/ });
    const guest = await person(server, { name: "Guest" }, context);
    await until(mode.ledger, (ledger) => !ledger.enabled, within("second person stops YOLO", ctx));
    for (const id of [session, active, manual, shared]) await check(id);
    assert.equal(await role(session), undefined);
    assert.equal(phase(session), undefined);
    await target.setPrivate({ private: false }, ctx);
    await check(session);
    assert.equal(await role(session), undefined);
    await assert.rejects(mode.toggle({ enabled: true }, ctx));
    const client = await server.client(guest, context);
    const pi = (await ctx.get(Workspace, { workspace: PI_WORKSPACE })).info.value.workspace;
    await assert.rejects(client.root((c) => c.get(Mode, { pi }), context));
    return session;
  });

  server = await server.restart(context);
  await visit(async ({ mode, role, ctx }) => {
    assert.equal(mode.ledger.value.enabled, false);
    assert.equal(
      mode.ledger.value.entries.some((entry) => entry.session === revoked),
      false,
    );
    assert.equal((await ctx.get(Workspace, { workspace: revoked })).info.value.private, false);
    assert.equal(await role(revoked), undefined);
    assert.equal(await role(shared), undefined);
    assert.equal(await role(manual), "admin");
    assert.equal(await role(active), "admin");
  });
});
