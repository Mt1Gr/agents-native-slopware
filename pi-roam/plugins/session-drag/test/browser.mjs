// From pi-roam: CHROMIUM_BIN=/path/to/chrome node --import @earendil-works/pi-roam/v1/testing/register plugins/session-drag/test/browser.mjs
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, idOf, ThingsList, until, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  ids,
  openPage,
  owner,
  person,
  TEST_MODEL_PROVIDER,
  testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";

const globalWorkspace = (server) => server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
const viewer = async (server) =>
  person(server, { name: "Viewer", in: [await globalWorkspace(server)], role: "viewer" }, ctx);
for (const as of [viewer, owner]) {
  const page = await openPage(
    {
      plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER],
      as,
      viewport: { width: 1280, height: 840, phone: false },
    },
    ctx,
  );
  try {
    await checkMove(page, as === viewer);
    assert.deepEqual(page.browser.errors, []);
    assert.deepEqual(page.server.errors, []);
  } catch (error) {
    await reportFailure(page, error);
  } finally {
    await page.close(ctx);
  }
}

async function checkMove(page, restricted) {
  const { browser: b, server } = page;
  const workspace = await globalWorkspace(server);
  const by = await owner(server, ctx);
  await testModelProvider(server, { workspace, by, script: ["ok"] }, ctx);
  const { workspace: project } = await server.host.root(
    async (c) =>
      makeWorkspace(
        await c.get(Things, {}),
        Project,
        {
          workspace,
          name: "Website",
          input: { folder: ids.folder(server.dataDir) },
          by: { kind: "person", person: by.person },
        },
        c,
      ),
    ctx,
  );
  // Moving back to Global loses this project-only provider and must require confirmation.
  await testModelProvider(server, { workspace: project, by, script: ["other"] }, ctx);
  let session;
  if (restricted) {
    const client = await server.client(by, ctx);
    session = await client.root(async (c) => {
      const root = await c.get(Workspace, { workspace });
      const shared = await root.makeWorkspace(
        {
          kind: SessionWorkspace.name,
          name: "Shared notes",
          input: { shared: true },
        },
        c,
      );
      return shared.workspace;
    }, ctx);
  }
  await page.open("/");
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  const title = "Override composer shortcuts — queue and recipient";
  const active = `document.querySelector('a[data-coding-row][aria-current="page"]')`;
  if (!restricted) {
    const box = '[contenteditable="true"]';
    await b.wait(`!!document.querySelector('${box}')`);
    await b.type(box, title);
    await b.enter();
    await b.wait(`${active}?.textContent === '${title}' && document.body.innerText.includes('ok')`);
    session = await b.evaluate(`${active}.dataset.codingRow`);
  } else {
    await b.wait(`!!document.querySelector('a[data-coding-row="${session}"]')`);
  }
  const parent = () =>
    server.host.root(async (c) => (await c.get(Workspace, { workspace: session })).info.value.parent, ctx);
  const center = (id) =>
    b.evaluate(`(() => {
    const r = document.querySelector('a[data-coding-row="${id}"]').getBoundingClientRect();
    return {x:r.x + 60, y:r.y + r.height/2};
  })()`);
  const mouse = (type, point, buttons) =>
    b.call("Input.dispatchMouseEvent", { type, ...point, button: "left", buttons });
  async function dragTo(to) {
    const from = await center(session);
    await mouse("mouseMoved", from, 0);
    await mouse("mousePressed", from, 1);
    await mouse("mouseMoved", { x: from.x + 16, y: from.y }, 1);
    // A fast release can arrive immediately after dragenter, without dragover.
    await mouse("mouseMoved", to, 1);
  }
  const search = `document.querySelector('[data-coding-rail-actions] [data-command-menu-button]')`;
  const zone = `document.querySelector('[data-mtgr-global]')`;
  const preview = `document.querySelector('[data-mtgr-preview]')`;
  // Expand before moving: Roam can open the active session's project during the move.
  await b.evaluate(`document.querySelector('[data-coding-fold="${project}"][aria-expanded="false"]')?.click()`);
  await b.wait(`!!document.querySelector('[data-coding-level="${project}"]')`);
  const to = await center(project);
  to.y =
    Math.ceil(
      await b.evaluate(`document.querySelector('a[data-coding-row="${project}"]').getBoundingClientRect().top`),
    ) + 1;
  // Headless screenshots can't see Chrome's Split View. Check what the browser receives instead.
  await b.evaluate(
    `window.addEventListener('dragstart', e => { window.dragTypes = [...e.dataTransfer.types]; }, { once: true })`,
  );
  await dragTo(to);
  const line = `document.querySelector('a[data-coding-row="${project}"]').parentElement`;
  await b.wait(`getComputedStyle(${line}).boxShadow !== 'none'`);
  if (restricted) {
    await mouse("mouseReleased", to, 0);
    await b.wait(`document.body.innerText.includes("Move didn't work: You have no access")`);
    assert.ok(
      await b.evaluate(
        `!!document.querySelector('[data-coding-level="${workspace}"] a[data-coding-row="${session}"]')`,
      ),
    );
    assert.equal(await parent(), workspace);
    console.log("PASS: viewer cannot move a shared session");
    return;
  }
  const types = await b.evaluate("window.dragTypes");
  assert.ok(!types.includes("text/uri-list"));
  assert.ok(types.includes("text/plain") && types.includes("application/x-pi-mentions+json"));
  assert.ok(await b.evaluate(`${preview}.getBoundingClientRect().top > ${line}.getBoundingClientRect().bottom`));
  assert.equal(await b.evaluate(`${preview}.innerText`), title);
  assert.ok(
    await b.evaluate(`(() => {
    const range = document.createRange();
    range.selectNodeContents(${preview});
    const bounds = ${preview}.getBoundingClientRect();
    return [...range.getClientRects()].every(r => r.right <= bounds.right && r.bottom <= bounds.bottom);
  })()`),
  );
  assert.ok(await b.evaluate(`getComputedStyle(${active}.parentElement).opacity < 1`));
  assert.equal(await b.evaluate(`${search}.checkVisibility() && !${zone}`), true);
  await mouse("mouseReleased", to, 0);
  await b.wait(
    `getComputedStyle(${line}).boxShadow === 'none' && document.querySelector('a[data-coding-row="${session}"]')?.closest('[data-coding-level]')?.dataset.codingLevel !== '${workspace}'`,
  );
  await b.wait(`!!document.querySelector('[data-coding-level="${project}"] a[data-coding-row="${session}"]')`);
  assert.equal(await parent(), project);
  await server.host.root(async (c) => {
    const things = await c.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
    const [row] = (await until(things.list, (list) => list.rows.length > 0, c)).rows;
    const agent = await c.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row) });
    await until(agent.location, (location) => location?.folder === server.dataDir, c);
  }, ctx);
  const original = await center(session);
  const bounds = await b.evaluate(`${search}.getBoundingClientRect().toJSON()`);
  // Exercise both edges beyond the original Search row.
  for (const outcome of ["escape", "cancel", "confirm"]) {
    const cancel = outcome === "escape";
    const global = { x: bounds.x + bounds.width / 2, y: cancel ? bounds.bottom + 2 : bounds.top - 2 };
    await dragTo(global);
    await b.wait(`${zone}?.textContent === 'Move to Global' && !${search}.checkVisibility()`);
    assert.deepEqual(await center(session), original);
    if (cancel) {
      const x = await b.evaluate(`${preview}.getBoundingClientRect().left`);
      await mouse("mouseMoved", { ...global, x: global.x + 50 }, 1);
      assert.equal(await b.evaluate(`${preview}.getBoundingClientRect().left`), x + 50);
    }
    const target = await b.evaluate(`${zone}.getBoundingClientRect().toJSON()`);
    assert.ok((await b.evaluate(`${preview}.getBoundingClientRect().top`)) > target.bottom);
    const newRow = await b.evaluate(`document.querySelector('[data-coding-new]').getBoundingClientRect().toJSON()`);
    assert.ok(newRow.top >= 0 && newRow.bottom <= target.top);
    assert.ok(target.top < global.y && target.bottom > global.y);
    assert.ok(
      target.bottom <=
        (await b.evaluate(
          `document.querySelector('a[data-coding-row="${project}"]').parentElement.getBoundingClientRect().top`,
        )),
    );
    if (cancel) await b.call("Input.cancelDragging");
    await mouse("mouseReleased", global, 0);
    await b.wait(`!${zone} && ${search}.checkVisibility()`);
    assert.equal(await b.evaluate(`!${preview}`), true);
    if (!cancel) {
      await b.wait(`!!document.querySelector('[data-things-confirm-go]')`);
      assert.equal(await parent(), project);
      await b.click(outcome === "cancel" ? "[data-things-confirm-cancel]" : "[data-things-confirm-go]");
      await b.wait(`!document.querySelector('[data-things-confirm-go]')`);
    }
    if (outcome !== "confirm") assert.equal(await parent(), project);
  }
  await b.wait(`${active}?.closest('[data-coding-level]')?.dataset.codingLevel === '${workspace}'`);
  assert.equal(await parent(), workspace);
  console.log("PASS: owner moves a session to a project and back");
}
