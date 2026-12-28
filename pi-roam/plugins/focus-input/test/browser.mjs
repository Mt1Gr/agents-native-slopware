// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/focus-input/test/browser.mjs
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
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
const active = `document.querySelector('a[data-coding-row][aria-current="page"]')?.textContent`;
async function ctrl(key, code, windowsVirtualKeyCode) {
  for (const type of ["rawKeyDown", "keyUp"]) {
    await b.call("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers: 2 });
  }
}
async function pick(label) {
  const item = `[...document.querySelectorAll('button,[role=menuitem],[role=option]')].find(e=>e.textContent==='${label}')`;
  await b.wait(`!!${item}`);
  await b.evaluate(`${item}.click()`);
}
try {
  copyFileSync(new URL("../../../config/keybindings.json", import.meta.url), join(server.dataDir, "keybindings.json"));
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
  await page.open("/");
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  for (const name of ["first", "second"]) {
    if (name === "second") {
      await pick("New");
      await b.wait(`!document.querySelector('[data-coding-session]')`);
    }
    const model = "[data-coding-start-composer] [data-providers-model-trigger]";
    await b.wait(`!!document.querySelector('${model}')`);
    await b.evaluate(`document.querySelector('${model}').focus()`);
    assert.ok(await b.evaluate(`document.activeElement.matches('${model}')`));
    await ctrl("i", "KeyI", 73);
    await b.wait(`document.activeElement.matches('${box}')`);
    await b.call("Input.insertText", { text: name });
    await b.enter();
    await b.wait(`${active} === '${name}' && document.body.innerText.includes('ok')`);
  }
  await b.type(box, "draft");
  for (const type of ["rawKeyDown", "keyUp"]) {
    await b.call("Input.dispatchKeyEvent", { type, key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 });
  }
  await b.wait(`document.getSelection().anchorOffset === 4`);
  await b.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  await b.evaluate(`document.querySelector('a[data-coding-row][aria-current="page"]').focus()`);
  for (let i = 0; i < 2; i++) {
    await ctrl("i", "KeyI", 73);
    await b.wait(`document.activeElement.matches('${box}')`, 2000);
    assert.equal(await b.evaluate(`document.getSelection().anchorOffset`), 4);
  }
  await b.call("Input.insertText", { text: "X" });
  assert.equal(await b.evaluate(`document.activeElement.innerText`), "drafXt");
  await b.evaluate(`document.activeElement.blur()`);
  await ctrl("i", "KeyI", 73);
  await b.wait(`document.activeElement.matches('${box}')`);
  await b.evaluate(`document.querySelector('a[data-coding-row][aria-current="page"]').focus()`);
  await ctrl("k", "KeyK", 75);
  await b.wait(`!!document.activeElement.closest('[role="dialog"]')`);
  await ctrl("i", "KeyI", 73);
  assert.ok(await b.evaluate(`!!document.activeElement.closest('[role="dialog"]')`));
  await b.call("Input.insertText", { text: "Focus message input" });
  await b.wait(`document.querySelector('[role="dialog"]').innerText.startsWith('Focus message input')`);
  await b.enter();
  await b.wait(`!document.querySelector('[role="dialog"]')`);
  await b.wait(`document.activeElement.matches('${box}')`);
  assert.equal(await b.evaluate(`document.activeElement.innerText`), "drafXt");
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
