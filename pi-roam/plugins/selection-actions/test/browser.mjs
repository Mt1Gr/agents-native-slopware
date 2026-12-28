// From pi-roam: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/selection-actions/test/browser.mjs
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { WidgetKind } from "@earendil-works/pi-roam/v1/html-widgets";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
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
  const session = await b.evaluate(`document.querySelector('[data-coding-session]').dataset.codingSession`);
  const { thing } = await server.host.root(
    async (c) =>
      makeThing(
        await c.get(Things, {}),
        WidgetKind,
        {
          workspace: session,
          name: "Selection widget",
          input: {
            html: `<p style="margin:100px 24px;font:24px monospace"><time>Try</time> <span style="display:none">hidden</span><a href="/old"><strong>this</strong></a> now</p>
              <script>
                new ResizeObserver(() => parent.postMessage({ widgetWidth: innerWidth }, '*')).observe(document.body);
                addEventListener('message', e => {
                  if (e.data === 'refresh') document.querySelector('a').href = '/new';
                });
              </script>`,
          },
          by: { kind: "person", person: page.as.person },
        },
        c,
      ),
    ctx,
  );
  await b.evaluate(
    `window.addEventListener('message', e => { if (e.data?.widgetWidth) window.widgetWidth = e.data.widgetWidth })`,
  );
  await b.click("[data-coding-add]");
  await b.click(`[data-coding-add-thing="${thing}"]`);
  const frame = "iframe[data-html-widgets-frame]";
  await b.settled(frame);
  await b.wait(`window.widgetWidth === document.querySelector('${frame}')?.clientWidth`);
  // In a shared tab group the widget has to work even with Chat unmounted.
  const from = await b.box('[data-pane-tab]:not([data-pane-tab="transcript"])');
  const chat = await b.box('[data-pane-tab="transcript"]');
  const tab = { button: "left", clickCount: 1, y: from.y + from.height / 2 };
  await b.call("Input.dispatchMouseEvent", { ...tab, type: "mousePressed", x: from.x + 24, buttons: 1 });
  for (let step = 1; step <= 12; step++) {
    const x = from.x + 24 + ((chat.x - from.x) * step) / 12;
    await b.call("Input.dispatchMouseEvent", { ...tab, type: "mouseMoved", x, buttons: 1 });
  }
  await b.call("Input.dispatchMouseEvent", { ...tab, type: "mouseReleased", x: chat.x + 24 });
  await b.wait(
    `!document.querySelector('${box}') && window.widgetWidth > 600 && window.widgetWidth === document.querySelector('${frame}')?.clientWidth`,
  );
  await b.settled(frame);
  await b.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  const rect = await b.box(frame);
  const point = { x: rect.x + 32, y: rect.y + 114, button: "left", clickCount: 1 };
  await b.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await b.call("Input.dispatchMouseEvent", { ...point, type: "mousePressed", buttons: 1 });
  for (const offset of [30, 80, 116]) {
    await b.call("Input.dispatchMouseEvent", { ...point, type: "mouseMoved", buttons: 1, x: point.x + offset });
  }
  await b.call("Input.dispatchMouseEvent", { ...point, type: "mouseReleased", x: point.x + 116 });
  await checkToolbar();
  // Wait for Chromium to route the pointer out of the sandbox and onto the popup.
  const copy = `${toolbar} [aria-label="Copy"]`;
  await b.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
  await b.callBrowser("Browser.grantPermissions", { browserContextId: b.context, permissions: [] });
  await b.click(copy);
  await b.wait(`document.querySelector('${toolbar} [data-copy-state="error"]')`);
  await b.evaluate(`document.querySelector('${frame}').contentWindow.postMessage('refresh', '*')`);
  const markdown = "Try [**this**](/new)";
  for (const [label, expected] of [
    ["Copy", "Try this"],
    ["Copy as Markdown", markdown],
  ]) {
    await b.callBrowser("Browser.resetPermissions", { browserContextId: b.context });
    await b.click(`${toolbar} [aria-label="${label}"]`);
    await b.wait(`document.querySelector('${toolbar} [aria-label="${label}"][data-copy-state="copied"]')`);
    // Only grant read access after the write succeeded under normal permissions.
    await b.callBrowser("Browser.grantPermissions", {
      browserContextId: b.context,
      permissions: ["clipboardReadWrite"],
    });
    assert.equal(await b.evaluate("navigator.clipboard.readText()"), expected);
  }
  await b.click(`${toolbar} [aria-label="Reply"]`);
  await b.wait(
    `document.activeElement.matches('${box}') && document.activeElement.innerText.includes('> ${markdown}')`,
  );
  assert.equal(await b.evaluate("document.activeElement.innerText.trim()"), `draft\n> short phrase\n\n> ${markdown}`);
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
