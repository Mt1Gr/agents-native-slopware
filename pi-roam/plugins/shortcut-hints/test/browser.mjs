// From pi-roam: CHROMIUM_BIN=/path/to/chrome node --import @earendil-works/pi-roam/v1/testing/register plugins/shortcut-hints/test/browser.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";

import defaults from "../../../config/keybindings.json" with { type: "json" };
import { reportFailure } from "../../../test/failure.mjs";

const page = await openPage(
  {
    plugins: [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER],
    as: owner,
    viewport: { width: 1120, height: 720, phone: false },
  },
  ctx,
);
const { browser: b, server } = page;
const box = '[contenteditable="true"]';
const visible = `!!document.querySelector('[data-shortcut-hint]')`;
const key = (key, code, modifiers, type = "rawKeyDown") =>
  b.call("Input.dispatchKeyEvent", { type, key, code, modifiers });
const hold = () => key("Control", "ControlLeft", 2);
const release = () => key("Control", "ControlLeft", 0, "keyUp");
const hint = (id) => `document.querySelector('[data-shortcut-hint="${id}"]')?.textContent`;
const config = join(server.dataDir, "keybindings.json");
try {
  writeFileSync(config, JSON.stringify(defaults));
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(server, { workspace, by: page.as, script: ["Ready."] }, ctx);
  await page.open("/");
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  await b.wait(`!!document.querySelector('${box}')`);
  await b.type(box, "Review the launch notes");
  await b.enter();
  await b.wait(`document.body.innerText.includes('Ready.')`);
  await b.type(box, "Draft");
  await hold();
  await release();
  await wait(500);
  assert.equal(await b.evaluate(visible), false);
  await hold();
  await wait(200);
  assert.equal(await b.evaluate(visible), false);
  await key("v", "KeyV", 2);
  await key("v", "KeyV", 2, "keyUp");
  await wait(500);
  assert.equal(await b.evaluate(visible), false);
  await release();
  await hold();
  await b.wait(`${hint("pi.coding.new-session")} === 'Alt+Enter'`);
  assert.equal(await b.evaluate(hint("pi.coding.hide-sidebar")), "Ctrl+G B");
  assert.equal(await b.evaluate(`!!${hint("mtgr.shortcut-hints.choose-project")}`), false);
  await b.evaluate(`window.dispatchEvent(new Event('blur'))`);
  await b.wait(`!(${visible})`);
  await release();
  await key("Enter", "Enter", 1);
  await b.wait(`!!document.querySelector('[data-coding-start-composer] button[data-coding-where]')`);
  await hold();
  await b.wait(`${hint("mtgr.shortcut-hints.choose-project")} === 'Alt+J'`);
  assert.equal(await b.evaluate(hint("pi.providers.change-model")), "Ctrl+L");
  await b.evaluate(`document.activeElement.blur()`);
  await b.wait(`${hint("pi.coding.hide-sidebar")} === 'Ctrl+B'`);
  await release();
  await b.wait(`!(${visible})`);
  await key("j", "KeyJ", 1);
  const picker = `document.querySelector('[role="dialog"]')?.innerText.includes('Change project')`;
  await b.wait(picker);
  await hold();
  await wait(500);
  assert.equal(await b.evaluate(visible), false);
  await release();
  await key("Escape", "Escape", 0);
  await b.wait(`!document.querySelector('[role="dialog"]')`);
  await b.click(box);
  writeFileSync(
    config,
    JSON.stringify({
      ...defaults,
      "pi.transcript.queue": { add: ["alt+[Enter]"], remove: ["alt+enter"] },
      "pi.providers.change-model": { remove: ["ctrl+l"] },
      "mtgr.shortcut-hints.choose-project": { add: ["ctrl+shift+j"] },
    }),
  );
  await hold();
  await b.wait(`${hint("mtgr.shortcut-hints.choose-project")} === 'Ctrl+Shift+J'`);
  assert.equal(await b.evaluate(`!!${hint("pi.coding.new-session")}`), false);
  assert.equal(await b.evaluate(`!!${hint("pi.providers.change-model")}`), false);
  await key("J", "KeyJ", 10);
  await b.wait(picker);
  await b.wait(`!(${visible})`);
  await release();
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
