import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
  DESKTOP,
  ids,
  openPage,
  owner,
  PHONE,
  TEST_MODEL_PROVIDER,
  testModelProvider,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { warnIfSlow } from "../../../../test/slow.mts";
import bundle from "../../../bundle.json" with { type: "json" };
import { reportFailure } from "../../../test/failure.mjs";

if (import.meta.main) {
  test("hover-archive", (t) => {
    warnIfSlow(t, 120);
    return archive();
  });
} else await archive();

async function archive() {
  // Drag, navigation, Review First and Archive all act on the same sidebar rows.
  const page = await openPage(
    {
      plugins: [...bundle.plugins.map((name) => join(import.meta.dirname, "../..", name)), TEST_MODEL_PROVIDER],
      as: owner,
      viewport: DESKTOP,
    },
    ctx,
  );
  const { browser: b, server } = page;
  const row = (id) => `a[data-coding-row="${id}"]`;
  const box = '[contenteditable="true"]';
  const active = `document.querySelector('a[data-coding-row][aria-current="page"]')`;
  async function start(store, title) {
    await b.type(box, title);
    await b.enter();
    // Auto-rename uses the same scripted answer for both sessions. Give each row a distinct archive label.
    await b.wait(`${active}?.textContent === 'ok' && !!document.querySelector('[data-transcript-answer] time')`);
    const workspace = await b.evaluate(`${active}.dataset.codingRow`);
    await store.renameWorkspace({ workspace, name: title }, ctx);
    await b.wait(`${active}?.textContent === '${title}'`);
    return workspace;
  }
  async function hover(id) {
    const { x, y, height } = await b.box(row(id));
    await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + 30, y: y + height / 2 });
  }
  try {
    copyFileSync(
      new URL("../../../config/keybindings.json", import.meta.url),
      join(server.dataDir, "keybindings.json"),
    );
    const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
    await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
    const { workspace: project } = await server.host.root(
      async (c) =>
        makeWorkspace(
          await c.get(Things, {}),
          Project,
          {
            workspace,
            name: "Website",
            input: { folder: ids.folder(server.dataDir) },
            by: { kind: "person", person: page.as.person },
          },
          c,
        ),
      ctx,
    );
    await page.open("/");
    const coding = `[...document.querySelectorAll('button')].find(button => button.textContent === 'Coding')`;
    await b.wait(`!!${coding}`);
    await b.evaluate(`${coding}.click()`);
    const store = await thingsStore(server.host, ctx);
    const target = await start(store, "Publish");
    await b.click("[data-coding-new]");
    await b.wait(`!document.querySelector('[data-coding-session]')`);
    const neighbor = await start(store, "Notes");
    await b.type(box, "keep this draft");
    const fold = `[data-coding-fold="${project}"][aria-expanded="false"]`;
    if (await b.evaluate(`!!document.querySelector('${fold}')`)) await b.click(fold);
    await b.wait(`!!document.querySelector('[data-coding-level="${project}"]')`);
    const to = await b.box(row(project));
    await b.drag(row(target), to.x + 40, to.y + to.height / 2);
    await b.wait(`!!document.querySelector('[data-coding-level="${project}"] ${row(target)}')`);
    assert.equal((await store.workspace(target, ctx)).parent, project);
    await b.click(row(target));
    await b.wait(`${active}?.dataset.codingRow === '${target}'`);
    await b.click(row(neighbor));
    const draft = `${active}?.dataset.codingRow === '${neighbor}' && document.querySelector('${box}')?.innerText.includes('keep this draft')`;
    await b.wait(draft);
    await hover(neighbor);
    await b.wait(`!!document.querySelector('[aria-label="Archive: Notes"]')`);
    await b.size(PHONE);
    await b.click("[data-coding-rail-open]");
    await b.wait(`!!document.querySelector('${row(neighbor)}')`);
    await hover(neighbor);
    await b.wait(`!document.querySelector('[aria-label="Archive: Notes"]')`);
    await b.size(DESKTOP);
    await b.wait(`!!document.querySelector('${row(target)}')`);
    await hover(target);
    await b.wait(`!!document.querySelector('[aria-label="Archive: Publish"]')`);
    const facts = { row: target, kind: SessionWorkspace.name };
    await store.setFacts({ ...facts, attention: "working" }, ctx);
    await b.wait(
      `!!document.querySelector('[data-coding-item-of="session"]:has(${row(target)}) [data-session-mark="working"]')`,
    );
    assert.equal(await b.evaluate(`!!document.querySelector('[aria-label="Archive: Publish"]')`), false);
    assert.equal((await store.workspace(target, ctx)).archivedAt, 0);
    await store.setFacts({ ...facts, attention: "none" }, ctx);
    await b.wait(`!!document.querySelector('[aria-label="Archive: Publish"]')`);
    assert.equal(await b.evaluate(`!!document.querySelector('[aria-label="Archive: Notes"]')`), false);
    assert.deepEqual(server.errors, []);
    await b.click('[aria-label="Archive: Publish"]');
    await b.wait(`!document.querySelector('${row(target)}')`);
    assert.ok(await b.evaluate(draft));
    await b.reload();
    await b.wait(draft);
    assert.ok((await store.workspace(target, ctx)).archivedAt > 0);
    assert.equal((await store.workspace(neighbor, ctx)).archivedAt, 0);
    assert.equal(await b.evaluate(`!!document.querySelector('${row(target)}')`), false);
    assert.deepEqual(b.errors, []);
    // Native Move followed by Archive also cancels the old move preview's read on 1.12.
    // Only that read can end here, after the move and archive have both persisted.
    if (server.errors.length) {
      assert.equal(server.errors.length, 1);
      const [{ kind, error }] = server.errors;
      assert.equal(kind, "host");
      assert.equal(error.kind, "transaction_cancelled");
      assert.equal(error.object, "pi.things.store");
      assert.equal(error.error.code, "released");
      assert.equal(
        error.error.message,
        `pi.things.move-reported(${workspace}|${target}|${project}|person:${page.as.person}): ended`,
      );
      console.warn("Roam released the archived session's previous move preview");
    }
  } catch (error) {
    await reportFailure(page, error);
  } finally {
    await page.close(ctx);
  }
}
