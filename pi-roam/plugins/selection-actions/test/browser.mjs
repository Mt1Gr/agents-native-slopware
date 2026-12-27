// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/selection-actions/test/browser.mjs
import assert from "node:assert/strict";
import { reportFailure } from "../../../test/failure.mjs";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";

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
const toolbar = "[data-selection-actions]";
const labels = ["Reply", "Copy", "Copy as Markdown"];
async function checkToolbar() {
  await b.settled(toolbar);
  assert.deepEqual(
    await b.evaluate(`Array.from(document.querySelectorAll('${toolbar} button'), button => button.ariaLabel)`),
    labels,
  );
  assert.equal(await b.evaluate(`document.querySelector('${toolbar}').innerText.trim()`), "");
}
try {
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(
    server,
    { workspace, by: page.as, script: ["Choose a short phrase within this answer."] },
    ctx,
  );
  await page.open("/");
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  await b.wait(`!!document.querySelector('${box}')`);
  await b.type(box, "Selection test");
  await b.enter();
  await b.wait(`!!document.querySelector('[data-transcript-answer] time')`);
  await b.type(box, "draft");
  await b.evaluate(`getSelection().selectAllChildren(document.activeElement)`);
  const { left, right, y } = await b.evaluate(`(() => {
    const text = document.querySelector('[data-transcript-markdown] p').firstChild;
    const range = document.createRange();
    range.setStart(text, 9);
    range.setEnd(text, 21);
    const {left, right, top, height} = range.getBoundingClientRect();
    return {left, right, y: top + height / 2};
  })()`);
  await b.call("Input.dispatchMouseEvent", {
    type: "mousePressed",
    button: "left",
    buttons: 1,
    clickCount: 1,
    x: left,
    y,
  });
  await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: right, y });
  await b.call("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, x: right, y });
  await b.wait(`!!document.querySelector('${toolbar}')`);
  await b.evaluate(`document.querySelector('${box}').dispatchEvent(new Event('scroll'))`);
  await b.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  await checkToolbar();
  for (const label of labels) {
    const rect = await b.box(`${toolbar} [aria-label="${label}"]`);
    await b.call("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
    await b.wait(`document.body.innerText.split('\\n').includes('${label}')`);
  }
  await b.click(`${toolbar} [aria-label="Reply"]`);
  await b.wait(
    `document.activeElement.matches('${box}') && document.activeElement.innerText.includes('> short phrase')`,
  );
  assert.equal(await b.evaluate("document.activeElement.innerText.trim()"), "draft\n> short phrase");
  await b.size({ width: 390, height: 844, phone: true });
  await b.wait(`!document.querySelector('${toolbar}')`);
  await b.evaluate(`getSelection().selectAllChildren(document.querySelector('[data-transcript-markdown] p'))`);
  await checkToolbar();
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
