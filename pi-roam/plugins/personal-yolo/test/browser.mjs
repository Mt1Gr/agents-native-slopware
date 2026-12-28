// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/personal-yolo/test/browser.mjs
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, PI_WORKSPACE, ShareList, until, Workspace } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  openPage,
  owner,
  TEST_MODEL_PROVIDER,
  testModelProvider,
  thingsStore,
  within,
} from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";

const page = await openPage(
  {
    plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER],
    as: owner,
    viewport: { width: 1280, height: 850, phone: false },
  },
  ctx,
);
const { browser: b, server } = page;
try {
  const store = await thingsStore(server.host, ctx);
  await (await server.client(page.as, ctx)).root(async (c) => {
    const root = await c.get(Workspace, { workspace: PI_WORKSPACE });
    const workspace = root.info.value.workspace;
    await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
    const make = async (shared) =>
      (
        await root.makeWorkspace(
          {
            kind: SessionWorkspace.name,
            name: shared ? "Shared" : "Daily notes",
            input: { shared },
          },
          c,
        )
      ).workspace;
    const first = await make(false);
    const second = await make(false);
    const shared = await make(true);
    const share = await c.get(ShareList, { workspace, thing: "" });
    const admins = (...sessions) =>
      until(
        share.list,
        ({ rows }) => {
          const actual = rows.filter((r) => r.party.kind === "agent" && r.set === "admin");
          return actual.length === sessions.length && actual.every((r) => sessions.includes(r.party.session));
        },
        within("Global Admin roles", c),
      );
    await root.setRole({ party: { kind: "agent", session: first }, role: "viewer" }, c);
    const target = await c.get(Workspace, { workspace: shared });
    const { invite } = await target.invite({ role: "viewer" }, c);
    await page.open("/");
    const control = "[data-personal-yolo-switch]";
    const off = 'button[title^="Give all session agents"][aria-pressed=false]';
    const on = 'button[title="Turn off YOLO"][aria-pressed=true]';
    await b.click('a[title="Open YOLO settings"]');
    await b.wait(`document.body.innerText.includes('Revoke all open invite links')`);
    await admins();
    assert.equal(target.info.value.private, false);
    await target.revokeInvite({ invite, removePeople: false }, c);
    await b.click(off);
    await admins(first, second, shared);
    assert.equal(target.info.value.private, true);
    await b.click(on);
    await admins();
    assert.equal((await store.rolesAt(workspace, c)).find((r) => r.party.session === first)?.role, "viewer");
    await b.wait(`document.body.innerText.includes('Give all session agents Global Admin')`);
    await b.evaluate(`document.querySelector('${control}').scrollIntoView({block:'center'})`);
    await b.click(control);
    await admins(first, second, shared);
    const elevate = (session) =>
      store.elevate(
        {
          workspace,
          party: { kind: "agent", session },
          until: Date.now() + 60000,
          by: { kind: "plugin", plugin: "pi.testing" },
        },
        ctx,
      );
    await elevate(first);
    await elevate(second);
    const text = `document.querySelector('[data-things-this-pi]').innerText`;
    for (const id of [first, second]) await b.wait(`${text}.includes('${id.slice(-8)}')`);
    assert.ok(!(await b.evaluate(`${text}.includes('Remove YOLO access')`)));
    await store.takeBack({ workspace, party: { kind: "agent", session: first } }, ctx);
    await b.wait(`${text}.includes('Remove YOLO access')`);
    await b.evaluate(
      `[...document.querySelectorAll('button')].find(el=>el.innerText.includes('Remove YOLO access')).click()`,
    );
    await admins(second, shared);
    const fresh = await make(true);
    await admins(second, shared, fresh);
    await target.invite({ role: "viewer" }, c);
    await b.wait(`document.querySelector('${control}').getAttribute('aria-checked') === 'false'`);
    await admins(second);
    assert.deepEqual(b.errors, []);
    assert.deepEqual(server.errors, []);
  }, ctx);
  console.log("PASS: YOLO navigation, modified grants, same-name sessions and invite cleanup");
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
