// CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/skill-picker/test/browser.mjs
import assert from "node:assert/strict";
import { reportFailure } from "../../../test/failure.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";

const page = await openPage(
  {
    plugins: [join(import.meta.dirname, ".."), TEST_MODEL_PROVIDER],
    as: owner,
    viewport: { width: 1120, height: 1020, phone: false },
  },
  ctx,
);
const { browser, server } = page;
try {
  const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
  await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
  const batch = Array.from({ length: 20 }, (_, i) => `check-${i}`);
  const longHint = "Check focus order and keyboard shortcuts";
  for (const name of [...batch, "write-tests", "project-only"]) {
    const dir = join(server.home, name === "project-only" ? "workshop/.pi/skills" : ".config/pi/skills", name);
    mkdirSync(dir, { recursive: true });
    const description = name === "check-0" ? longHint : `Run ${name}`;
    writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\nTest.`);
  }
  const prompts = join(server.home, ".config/pi/prompts");
  mkdirSync(prompts, { recursive: true });
  writeFileSync(join(prompts, "fix-cr-findings.md"), "---\ndescription: Fix review findings\n---\nReview $1");
  writeFileSync(join(prompts, "review.md"), "---\ndescription: Review changes\n---\nReview changes");
  await server.host.root(
    async (c) =>
      makeWorkspace(
        await c.get(Things, {}),
        Project,
        {
          workspace,
          name: "Workshop",
          input: { folder: ids.folder(join(server.home, "workshop")) },
          by: { kind: "person", person: page.as.person },
        },
        c,
      ),
    ctx,
  );
  await page.open("/");
  await browser.wait(`document.body.innerText.includes("Coding")`);
  await browser.click("button:not([aria-label])");
  const rows = `Array.from(document.querySelectorAll('[role=option]'), row => row.innerText.split('\\n')[0])`;
  const type = (text) => browser.call("Input.insertText", { text });
  const replace = async (text) => {
    await browser.evaluate(`document.execCommand('selectAll')`);
    await type(text);
  };
  await browser.type("[data-message]", "$fix");
  await browser.wait(`document.body.innerText.includes('Fix review findings')`);
  await browser.enter();
  await browser.wait(`document.querySelector('[data-message]').textContent.startsWith('/fix-cr-findings')`);
  await replace("$");
  await browser.wait(`document.querySelector('[role=option]')?.innerText.includes('fix-cr-findings')`);
  const headings = `Array.from(document.querySelectorAll('[role=listbox] legend'), label => label.textContent)`;
  assert.deepEqual(await browser.evaluate(headings), ["Prompt templates", "Skills"]);
  assert.ok(
    await browser.evaluate(`document.querySelector('[role=listbox] fieldset').innerText.includes('Review changes')`),
  );
  // Hit-test so a row covered by the pinned heading doesn't count as visible.
  const visible = `Array.from(document.querySelectorAll('[role=option]')).filter(option => {
    const box = option.getBoundingClientRect();
    return option.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })`;
  await browser.wait(`!document.querySelector('[role=listbox]').parentElement.getAnimations().length`);
  assert.equal(await browser.evaluate(`${visible}.length`), 9);
  await browser.evaluate(`document.querySelector('[role=listbox]').scrollTop = 10000`);
  assert.equal(await browser.evaluate(`${visible}.length`), 10);
  assert.equal(
    await browser.evaluate(`${visible}.at(-1) === document.querySelectorAll('[role=option]').item(21)`),
    true,
  );
  await replace("/fix");
  await browser.wait(`document.body.innerText.includes('Nothing found')`);
  assert.ok(!(await browser.evaluate(`document.body.innerText`)).includes("Fix review findings"));
  await replace("Use $");
  await browser.wait(`${rows}.length >= 6`);
  assert.deepEqual(await browser.evaluate(headings), ["Skills"]);
  assert.ok(!(await browser.evaluate(rows)).includes("write-tests"));
  await type("wrtst");
  await browser.wait(`${rows}[0] === 'write-tests'`);
  await browser.enter();
  await browser.wait(`document.querySelector('[data-message]').textContent.includes('@write-tests')`);
  await type("$");
  await browser.wait(`${rows}[0] === 'write-tests'`);
  await browser.enter();
  await type("$check-1");
  await browser.wait(`${rows}[0] === 'check-1'`);
  await browser.enter();
  await type("$");
  await browser.wait(`${rows}.length === 21`);
  assert.deepEqual((await browser.evaluate(rows)).slice(0, 3), ["write-tests", "check-1", "check-0"]);
  await browser.escape();
  await browser.wait(`${rows}.length === 0`);
  await type(" $(@");
  await browser.wait(`!document.querySelector('[data-message]') || !!document.querySelector('[data-suggestion]')`);
  assert.ok(await browser.evaluate(`!!document.querySelector('[data-message]')`), browser.errors.join("\n"));
  await browser.escape();
  await type(" @foo $project-only");
  await browser.wait(`document.body.innerText.includes('No matching skills')`);
  await browser.escape();
  await browser.click("[data-coding-start-places] button");
  const workshop = `Array.from(document.querySelectorAll('[role=option]')).find(row => row.innerText.includes('Workshop'))`;
  await browser.wait(`!!${workshop}`);
  const { x, y } = await browser.evaluate(`(() => {
    const r = ${workshop}.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await browser.call("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
  await browser.wait(`!!document.querySelector('[data-coding-start-reset]')`);
  await browser.type("[data-message]", " $project-only");
  await browser.wait(`${rows}[0] === 'project-only'`);
  await browser.click("[data-composer-send]");
  await browser.wait(`document.body.innerText.includes('@project-only')`);
  await browser.wait(`!!document.querySelector('[data-transcript-answer] time')`);
  await browser.size({ width: 390, height: 844, phone: true });
  await browser.type("[data-message]", "$check");
  await browser.wait(`${rows}.includes('check-0') && ${rows}.includes('check-1')`);
  const tops = await browser.evaluate(`Object.fromEntries(Array.from(document.querySelectorAll('[role=option] span'),
    span => [span.textContent, span.getBoundingClientRect().top]))`);
  assert.ok(tops[longHint] > tops["check-0"], "Long description moves below its skill name");
  assert.equal(tops["Run check-1"], tops["check-1"], "Short description stays on the same line");
  assert.deepEqual(browser.errors, []);
  assert.deepEqual(server.errors, []);
} catch (error) {
  await reportFailure(page, error);
} finally {
  await page.close(ctx);
}
