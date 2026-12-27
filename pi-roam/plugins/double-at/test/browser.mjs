// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/double-at/test/browser.mjs
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";

const page = await openPage(
  {
    plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER],
    as: owner,
    viewport: { width: 1280, height: 840, phone: false },
  },
  ctx,
);
const { browser: b, server } = page;
const box = '[contenteditable="true"]';
const insert = (text) => b.call("Input.insertText", { text });
async function search(query) {
  await insert("@");
  await b.wait(`document.activeElement.textContent.includes('@')`);
  await insert("@");
  await b.wait(`document.activeElement.ariaLabel === 'Search sessions and projects'`);
  await insert(query);
}
async function tab() {
  for (const type of ["rawKeyDown", "keyUp"]) {
    await b.call("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  }
  await b.wait(`document.activeElement.matches('${box}')`);
}
try {
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
  await page.open("/");
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  await b.wait(`!!document.querySelector('${box}')`);
  await b.type(box, "first");
  await b.enter();
  await b.wait(`!!document.querySelector('[data-transcript-answer] time')`);
  await b.evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='New').click()`);
  await b.wait(`!document.querySelector('[data-coding-session]') && !!document.querySelector('${box}')`);
  await b.type(box, "Review  later");
  await b.evaluate(`getSelection().modify('move', 'backward', 'word')`);
  await b.evaluate(`getSelection().modify('move', 'backward', 'character')`);
  await search("zzzz");
  await b.wait(`document.body.innerText.includes('No matching sessions')`);
  assert.equal(await b.evaluate(`document.activeElement.getAttribute('aria-activedescendant')`), null);
  await tab();
  await insert("X");
  assert.equal(await b.evaluate("document.activeElement.textContent"), "Review X later");
  await insert(" ");
  await search("first");
  await b.wait(
    `document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))?.ariaLabel === 'first'`,
  );
  await tab();
  assert.match(await b.evaluate("document.activeElement.textContent"), /^Review X .*@first session.* later$/);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
