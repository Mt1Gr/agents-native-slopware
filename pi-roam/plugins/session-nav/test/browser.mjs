// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/session-nav/test/browser.mjs
import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ReadAt, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { ids, openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";

const page = await openPage(
  {
    plugins: [
      fileURLToPath(new URL("../", import.meta.url)),
      fileURLToPath(new URL("../../review-first/", import.meta.url)),
      TEST_MODEL_PROVIDER,
    ],
    as: owner,
    viewport: { width: 1280, height: 840, phone: false },
  },
  ctx,
);
const { browser: b, server } = page;
const box = '[contenteditable="true"]';
const active = `document.querySelector('a[data-coding-row][aria-current="page"]')?.textContent`;
async function press(key, code, modifiers = 3) {
  for (const type of ["rawKeyDown", "keyUp"]) {
    await b.call("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, modifiers });
  }
}
async function pick(label) {
  const item = `[...document.querySelectorAll('button,[role=menuitem],[role=option]')].find(e=>e.textContent==='${label}')`;
  await b.wait(`!!${item}`);
  await b.evaluate(`${item}.click()`);
}
const selected = (title) =>
  `[...document.querySelectorAll('[role=tab][aria-selected=true]')].some(e=>e.textContent==='${title}')`;
try {
  copyFileSync(new URL("../../../config/keybindings.json", import.meta.url), join(server.dataDir, "keybindings.json"));
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
  await server.host.root(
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
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  async function add(name) {
    if (name !== "saved") {
      await pick("New");
      await b.wait(`!document.querySelector('[data-coding-session]')`);
    }
    await b.wait(`!!document.querySelector('${box}')`);
    await b.type(box, name);
    await b.enter();
    await b.wait(`${active} === '${name}' && document.body.innerText.includes('ok')`);
    return b.evaluate(`document.querySelector('a[data-coding-row][aria-current="page"]').dataset.codingRow`);
  }
  async function followUp(session) {
    const { person, name } = page.as;
    await server.host.root(
      async (c) =>
        (await c.get(SessionControl, { session })).send(
          {
            text: "follow up",
            requestId: `follow-up-${session}`,
            author: { kind: "person", person, name },
          },
          c,
        ),
      ctx,
    );
    await b.wait(
      `document.querySelector('a[data-coding-row="${session}"]').closest('li').querySelector('[data-session-mark="unread"]')`,
    );
  }
  const sessions = {};
  for (const name of ["saved", "first", "second", "third", "fourth"]) {
    const session = await add(name);
    sessions[name] = session;
    if (name === "saved") {
      await b.evaluate(`document.querySelector('[aria-label="Actions for saved"]').click()`);
      await pick("Pin");
      await b.wait(`document.querySelector('[data-coding-pinned-item]')`);
    }
    if (name === "first" || name === "second") {
      // The transcript must report the first answer seen before we leave it.
      await server.host.root(
        async (c) => {
          const root = await c.get(Workspace, { workspace });
          await until(
            root.children,
            (list) => list.rows.some((row) => row.workspace === session && row.presence.marks?.[ReadAt.name]),
            c,
          );
        },
        ctx,
        { principal: page.as },
      );
    }
    if (name === "second") {
      // Give first an unseen answer, then create a newer idle session so activity order differs.
      await followUp(sessions.first);
    }
  }
  const order = () =>
    b.evaluate(`[...document.querySelectorAll('a[data-coding-row], [data-coding-archive-fold]')]
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map(e => e.textContent)`);
  assert.deepEqual(await order(), ["saved", "first", "fourth", "third", "second", "Website", "Archive"]);
  if (await b.evaluate(`CSS.supports('reading-flow: flex-visual')`)) {
    await b.evaluate(`document.querySelector('[aria-label="Actions for first"]').focus()`);
    await press("Tab", 9, 0);
    assert.equal(await b.evaluate("document.activeElement.textContent"), "fourth");
  }
  // Below third on screen is second. Roam's activity-order neighbour is first.
  await b.evaluate(`document.querySelector('[aria-label="Actions for third"]').click()`);
  await b.click('[data-coding-action="pi.coding.archive"]');
  await b.wait(`!document.querySelector('[aria-label="Actions for third"]')`);
  assert.equal(await b.evaluate("document.activeElement.textContent"), "second");
  for (const [key, code, name] of [
    ["ArrowDown", 40, "second"],
    ["ArrowUp", 38, "fourth"],
    ["ArrowUp", 38, "first"],
  ]) {
    await b.click(box);
    await press(key, code);
    await b.wait(`${active} === '${name}' && !!document.querySelector('${box}')`);
  }
  await b.wait(`!document.querySelector('[data-session-mark="unread"]')`);
  assert.deepEqual(await order(), ["saved", "fourth", "first", "second", "Website", "Archive"]);

  // While Delete is open, second moves above first. The last row now backs up to fourth.
  await b.click(`a[data-coding-row="${sessions.fourth}"]`);
  await b.wait(`${active} === 'fourth'`);
  await b.evaluate(`document.querySelector('[aria-label="Actions for first"]').click()`);
  await b.click('[data-coding-action="pi.coding.remove"]');
  await b.wait(`document.querySelector('[data-coding-confirm]')`);
  await followUp(sessions.second);
  assert.deepEqual(await order(), ["saved", "second", "fourth", "first", "Website", "Archive"]);
  await b.evaluate(`window.focusedRows = []; document.addEventListener('focusin', e => {
    if (e.target.matches('a[data-coding-row]')) window.focusedRows.push(e.target.textContent);
  }, true)`);
  await b.click("[data-coding-confirm] [data-things-confirm-go]");
  await b.wait(`!document.querySelector('[aria-label="Actions for first"]') && window.focusedRows.length`);
  assert.equal(await b.evaluate("window.focusedRows.at(-1)"), "fourth");

  // Clearing unread moves second below the fold in a short rail.
  await b.call("Emulation.setDeviceMetricsOverride", { width: 1280, height: 470, mobile: false, deviceScaleFactor: 1 });
  for (let i = 0; i < 9; i++) await add(`idle${i}`);
  await b.click(`a[data-coding-row="${sessions.saved}"]`);
  await b.wait(`${active} === 'saved' && !!document.querySelector('${box}')`);
  await b.click(box);
  await press("ArrowDown", 40);
  await b.wait(`${active} === 'second' && !document.querySelector('[data-session-mark="unread"]')`);
  const row = await b.box(`a[data-coding-row="${sessions.second}"]`);
  const rail = await b.box("[data-coding-rail-scroll]");
  assert.ok(row.y >= rail.y && row.y + row.height <= rail.y + rail.height, JSON.stringify({ row, rail }));

  for (const title of ["Files", "Changes"]) {
    await b.click('[aria-label="Add a view"]');
    await pick(title);
    await b.wait(selected(title));
  }
  await press("ArrowLeft", 37);
  await b.wait(selected("Files"));
  await press("ArrowRight", 39);
  await b.wait(selected("Changes"));
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
  console.log("PASS: session and tab shortcuts");
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
