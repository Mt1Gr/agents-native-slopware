import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx, idOf, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { openPage, owner, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";

for (const scenario of ["retry", "unborn", "local", "origin"]) {
  const page = await openPage(
    {
      plugins: [join(import.meta.dirname, ".."), TEST_MODEL_PROVIDER],
      as: owner,
      viewport: { width: 1120, height: 800, phone: false },
    },
    ctx,
  );
  const { browser, server } = page;
  try {
    const cwd = join(server.home, "ruby-learning");
    const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
    execFileSync("git", ["init", "-qb", "main", cwd]);
    const commit = () =>
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.org",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--allow-empty",
        "-qm",
        "seed",
      );
    if (scenario === "local" || scenario === "origin") commit();
    if (scenario === "origin") git("remote", "add", "origin", cwd);
    writeFileSync(join(cwd, "AGENTS.md"), "Practice Ruby");
    writeFileSync(join(cwd, "hello_world.rb"), 'puts "hello"');
    const workspace = await server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);
    await testModelProvider(server, { workspace, by: page.as, script: ["ruby-task", "ruby-response"] }, ctx);
    await page.open("/");
    await browser.click('[data-app-tile="coding"]');
    await browser.click("[data-coding-where]");
    const choose = `Array.from(document.querySelectorAll('[role=option]')).find(row => row.innerText.includes('Choose a folder'))`;
    await browser.wait(`!!${choose}`);
    await browser.evaluate(`${choose}.click()`);
    await browser.wait(`!${choose} && document.activeElement.tagName === 'INPUT'`);
    await browser.call("Input.insertText", { text: cwd });
    await browser.wait(`document.querySelector('[role=option]')?.innerText.includes(${JSON.stringify(`Use ${cwd}`)})`);
    await browser.click('[role=option]:not([aria-disabled="true"])');
    const status = `document.querySelector('[data-coding-start-composer] output')`;
    const clickAction = async (label) => {
      const button = `Array.from(${status}?.querySelectorAll('button') ?? []).find(b => b.innerText.trim() === ${JSON.stringify(label)})`;
      await browser.wait(`!!${button}`);
      await browser.evaluate(`${button}.click()`);
    };
    await browser.wait(`!!document.querySelector('[aria-label="New worktree"]')`);
    await browser.type("[data-message]", "Practice Ruby");
    await browser.wait(`!${status} || ${status}.innerText.includes('Retry')`);
    assert.deepEqual(git("worktree", "list", "--porcelain").match(/^worktree .+$/gm), [`worktree ${cwd}`]);
    assert.equal(await browser.evaluate(`!!${status}`), false);
    await browser.enter();
    if (scenario === "retry" || scenario === "unborn") {
      await browser.wait(`${status}?.innerText.includes('Use current folder')`);
      assert.match(await browser.evaluate(`${status}.innerText`), /edits your files directly/);
    }
    if (scenario === "retry") {
      // A missing checkout during Retry must not turn New worktree into a direct edit.
      renameSync(join(cwd, ".git"), join(server.home, "saved.git"));
      await clickAction("Retry");
      await browser.wait(`${status}?.innerText.includes('Worktree unavailable')`);
      assert.ok(await browser.evaluate(`!!document.querySelector('[aria-label="New worktree"]')`));
      await browser.click("[data-message]");
      await browser.enter();
      await browser.wait(`document.body.innerText.includes('Message not sent')`);
      renameSync(join(server.home, "saved.git"), join(cwd, ".git"));
      commit();
      await clickAction("Retry");
    }
    if (scenario === "unborn") {
      await browser.wait(`document.body.innerText.includes('Message not sent')`);
      assert.equal(await browser.text("[data-message]"), "Practice Ruby");
      await clickAction("Use current folder");
    } else if (scenario !== "origin") {
      await clickAction("Use local base");
    }
    if (scenario !== "origin") {
      await browser.wait(`!${status}`);
      if (scenario === "unborn")
        assert.ok(await browser.evaluate(`!!document.querySelector('[aria-label^="Current folder:"]')`));
      await browser.click("[data-message]");
      await browser.enter();
    }
    const active = `document.querySelector('a[data-coding-row][aria-current=page]')`;
    await browser.wait(
      `${active}?.textContent === 'Practice Ruby' && /ruby-(task|response)/.test(document.body.innerText)`,
    );
    const session = await browser.evaluate(`${active}.dataset.codingRow`);
    const folder = await server.host.root(async (c) => {
      const things = await c.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
      const [row] = (await until(things.list, (list) => list.rows.length > 0, c)).rows;
      const agent = await c.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row) });
      return (await until(agent.location, Boolean, c)).folder;
    }, ctx);
    if (scenario !== "unborn") {
      assert.notEqual(folder, cwd);
      assert.ok(
        git("worktree", "list", "--porcelain").includes(`worktree ${folder}\nHEAD ${git("rev-parse", "HEAD")}`),
      );
    } else {
      assert.equal(folder, cwd);
      assert.equal(git("for-each-ref"), "");
      assert.deepEqual(git("worktree", "list", "--porcelain").match(/^worktree .+$/gm), [`worktree ${cwd}`]);
    }
    assert.equal(git("branch", "--show-current"), "main");
    assert.equal(git("status", "--porcelain"), "?? AGENTS.md\n?? hello_world.rb");
    assert.equal(readFileSync(join(cwd, "AGENTS.md"), "utf8"), "Practice Ruby");
    assert.equal(readFileSync(join(cwd, "hello_world.rb"), "utf8"), 'puts "hello"');
    assert.deepEqual(browser.errors, []);
    assert.deepEqual(server.errors, []);
  } catch (error) {
    await reportFailure(page, error);
  } finally {
    await page.close(ctx);
  }
}
