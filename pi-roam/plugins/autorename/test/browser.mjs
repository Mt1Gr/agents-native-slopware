import assert from "node:assert/strict";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import {
  openPage,
  owner,
  TEST_MODEL_PROVIDER,
  testModelProvider,
  thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";

const page = await openPage(
  {
    plugins: [join(import.meta.dirname, ".."), TEST_MODEL_PROVIDER],
    as: owner,
    viewport: { width: 1120, height: 840, phone: false },
  },
  ctx,
);
const { browser, server } = page;
const current = `document.querySelector('a[data-coding-row][aria-current="page"]')`;
try {
  const store = await thingsStore(server.host, ctx);
  // A title request has no prior assistant answers. Only a normal follow-up gets the second response.
  await testModelProvider(
    server,
    { workspace: store.pi, by: page.as, script: ["“Fix CSV exports”\nExplanation", "Follow-up done"] },
    ctx,
  );
  await page.open("/");
  await browser.wait(`document.body.innerText.includes('Coding')`);
  await browser.click("button:not([aria-label])");
  await browser.type("[data-message]", "Please fix the quoting of commas when exporting a CSV file.");
  await browser.enter();
  await browser.wait(
    `${current}?.textContent === 'Fix CSV exports' && !!document.querySelector('[data-transcript-answer] time')`,
  );
  const workspace = await browser.evaluate(`${current}.dataset.codingRow`);
  const name = async () => (await store.workspace(workspace, ctx)).name;
  assert.equal(await name(), "Fix CSV exports");
  await store.renameWorkspace({ workspace, name: "My title" }, ctx);
  await browser.wait(`${current}.textContent === 'My title'`);
  await browser.type("[data-message]", "Add a regression test too.");
  await browser.enter();
  await browser.wait(`document.body.innerText.includes('Follow-up done')`);
  assert.equal(await name(), "My title");
  await browser.type("[data-message]", "unsent draft");
  for (const type of ["rawKeyDown", "keyUp"]) {
    await browser.call("Input.dispatchKeyEvent", {
      type,
      key: "k",
      code: "KeyK",
      windowsVirtualKeyCode: 75,
      modifiers: 2,
    });
  }
  await browser.wait(`!!document.activeElement.closest('[role="dialog"]')`);
  await browser.call("Input.insertText", { text: "/auto-rename" });
  await browser.wait(`document.querySelector('[role="dialog"]').innerText.includes('Auto-rename session')`);
  await browser.enter();
  await browser.wait(`${current}.textContent === 'Fix CSV exports'`);
  assert.equal(await browser.text("[data-message]"), "unsent draft");
  await browser.call("Page.reload", {});
  await browser.wait(
    `${current}?.dataset.codingRow === '${workspace}' && ${current}.textContent === 'Fix CSV exports' && document.querySelectorAll('[data-transcript-answer] time').length === 2`,
  );
  assert.equal(await name(), "Fix CSV exports");
  assert.deepEqual(browser.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
