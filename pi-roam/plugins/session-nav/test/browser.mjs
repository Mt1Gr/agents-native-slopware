// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/session-nav/test/browser.mjs
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";

const page = await openPage({
  plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER],
  as: owner,
  viewport: { width: 1280, height: 840, phone: false },
}, ctx);
const { browser: b, server } = page;
const box = '[contenteditable="true"]';
const active = `document.querySelector('a[data-coding-row][aria-current="page"]')?.textContent`;
async function arrow(key, code) {
  for (const type of ["rawKeyDown", "keyUp"]) {
    await b.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, modifiers: 3 });
  }
}
async function pick(label) {
  const item = `[...document.querySelectorAll('button,[role=menuitem],[role=option]')].find(e=>e.textContent==='${label}')`;
  await b.wait(`!!${item}`);
  await b.evaluate(`${item}.click()`);
}
const selected = (title) => `[...document.querySelectorAll('[role=tab][aria-selected=true]')].some(e=>e.textContent==='${title}')`;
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
    await b.wait(`!!document.querySelector('${box}')`);
    await b.type(box, name);
    await b.enter();
    await b.wait(`${active} === '${name}' && document.body.innerText.includes('ok')`);
  }
  for (const [key, code, name] of [["ArrowDown", 40, "first"], ["ArrowUp", 38, "second"]]) {
    await b.click(box);
    await arrow(key, code);
    await b.wait(`${active} === '${name}' && !!document.querySelector('${box}')`);
  }
  for (const title of ["Files", "Changes"]) {
    await b.click('[aria-label="Add a view"]');
    await pick(title);
    await b.wait(selected(title));
  }
  await arrow("ArrowLeft", 37);
  await b.wait(selected("Files"));
  await arrow("ArrowRight", 39);
  await b.wait(selected("Changes"));
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
  console.log("PASS: session and tab shortcuts");
} finally {
  await page.close(ctx);
}
