// From pi-roam: node --import @earendil-works/pi-roam/v1/testing/register plugins/read-delay/test/browser.mjs
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { ReadAt, SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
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
const active = `document.querySelector('a[data-coding-row][aria-current="page"]')`;
try {
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(server, { workspace, by: page.as, script: ["ok\n\n".repeat(30)] }, ctx);
  await page.open("/");
  await b.wait(`document.body.innerText.includes('Coding')`);
  await b.click("button:not([aria-label])");
  await b.wait(`!!document.querySelector('${box}')`);
  await b.type(box, "Review");
  await b.enter();
  await b.wait(`${active}?.textContent === 'Review' && document.body.innerText.includes('ok')`);
  const session = await b.evaluate(`${active}.dataset.codingRow`);
  const row = `a[data-coding-row="${session}"]`;
  const unread = `document.querySelector('${row}').closest('li').querySelector('[data-session-mark="unread"]')`;
  const mark = () =>
    server.host.root(
      async (c) => {
        const root = await c.get(Workspace, { workspace });
        const read = (list) => list.rows.find((item) => item.workspace === session)?.presence.marks?.[ReadAt.name];
        return read(await until(root.children, (list) => !!read(list), c));
      },
      ctx,
      { principal: page.as },
    );
  const initial = await mark();
  async function leave() {
    await b.evaluate(`[...document.querySelectorAll('button')].find(e=>e.textContent==='New').click()`);
    await b.wait(`!document.querySelector('[data-transcript]')`);
  }
  async function visit() {
    await b.click(row);
    await b.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length >= 2`);
  }
  async function followUp(text) {
    const { person, name } = page.as;
    await server.host.root(
      async (c) =>
        (await c.get(SessionControl, { session })).send(
          {
            text,
            requestId: crypto.randomUUID(),
            author: { kind: "person", person, name },
          },
          c,
        ),
      ctx,
    );
    await b.wait(unread);
  }
  await leave();
  await followUp("Please review these changes.");
  await visit();
  await pause(300);
  await leave();
  await pause(1600);
  assert.equal(await mark(), initial);
  assert.ok(await b.evaluate(`!!${unread}`));
  await visit();
  await pause(700);
  await b.call("Emulation.setFocusEmulationEnabled", { enabled: false });
  const tab = await b.callBrowser("Target.createTarget", { url: "about:blank", browserContextId: b.context });
  await b.wait("!document.hasFocus()");
  await pause(1600);
  assert.equal(await mark(), initial);
  await b.callBrowser("Target.closeTarget", { targetId: tab.targetId });
  await b.call("Page.bringToFront");
  await b.wait("document.hasFocus()");
  await pause(1000);
  assert.equal(await mark(), initial);
  const scroller = `document.querySelector('[data-transcript-scroller]')`;
  await b.evaluate(`${scroller}.scrollTop = 0`);
  assert.ok(await b.evaluate(`${scroller}.scrollHeight > 1.25 * ${scroller}.clientHeight`));
  await pause(1600);
  assert.equal(await mark(), initial);
  await b.evaluate(`${scroller}.scrollTop = ${scroller}.scrollHeight`);
  await pause(800);
  assert.equal(await mark(), initial);
  await b.wait(`!${unread}`);
  const settled = await mark();
  assert.ok(settled > initial);

  // Send before the wait ends. The next answer still needs its own interval.
  await leave();
  await followUp("One more question");
  await visit();
  await b.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length === 3`);
  await b.type(box, "Thanks");
  await b.enter();
  await b.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length === 4`);
  const replied = await mark();
  assert.ok(replied > settled);
  await b.wait(unread);
  await b.wait(`!${unread}`);
  const beforeUpload = await mark();
  assert.ok(beforeUpload > replied);

  // Hold a real attachment PUT until a newer answer arrives after pressing Send.
  await b.wait(`!!document.querySelector('[data-composer-attach]')`);
  await b.evaluate(`(() => {
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function(body) {
      if (!(body instanceof File)) return send.call(this, body);
      XMLHttpRequest.prototype.send = send;
      window.finishUpload = () => send.call(this, body);
    };
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['notes'], 'notes.txt', { type: 'text/plain' }));
    document.querySelector('[data-transcript]').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
  })()`);
  await b.wait(`!!window.finishUpload`);
  await b.click(box);
  await b.enter();
  await b.wait(`!!document.querySelector('[data-upload-waiting]')`);
  await followUp("While the file uploads");
  await b.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length === 5`);
  await pause(200);
  await b.evaluate("window.finishUpload()");
  await b.wait(`document.querySelectorAll('[data-transcript-answer="final"]').length === 6`);
  assert.equal(await mark(), beforeUpload);
  assert.deepEqual(b.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
