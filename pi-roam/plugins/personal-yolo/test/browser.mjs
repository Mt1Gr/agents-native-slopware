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
    await page.open("/");
    await b.wait(`document.body.innerText.includes('Coding')`);
    await b.click("button:not([aria-label])");
    await b.wait(`!!document.querySelector('[data-coding-pi-settings]')`);
    await b.click("[data-coding-pi-settings]");
    const control = "[data-personal-yolo-switch]";
    await b.wait(`document.body.innerText.includes('Give private sessions Global Admin')`);
    await b.evaluate(`document.querySelector('${control}').scrollIntoView({block:'center'})`);
    await b.click(control);
    await admins(first, second);
    await b.click("[data-coding-pi-settings]");
    await b.wait(`!document.querySelector('${control}')`);
    await b.click('a[title="Open YOLO settings"]');
    await b.wait(`document.activeElement.matches('${control}[aria-checked=true]')`);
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
    await admins(second);
    const fresh = await make(false);
    await admins(second, fresh);
    await (await c.get(Workspace, { workspace: shared })).invite({ role: "viewer" }, c);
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
