// Opt-in: CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/slopware-updater/test/browser.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { openPage, owner, person, TEST_MODEL_PROVIDER, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { reportFailure } from "../../../test/failure.mjs";
import { Updates } from "../contract.ts";

const home = mkdtempSync(join(tmpdir(), "slopware-page-"));
const { HOME, PATH } = process.env;
process.env.HOME = home;
const cwd = join(home, ".local/share/agents-native-slopware");
const plugin = join(home, ".local/share/mtgr.slopware-updater");
const source = new URL("../../../", import.meta.url);
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
const offer = '[aria-label="Update available"]';
const options = {
  plugins: [plugin, TEST_MODEL_PROVIDER],
  viewport: { width: 1280, height: 840, phone: false },
  colorScheme: "dark",
};
const globalWorkspace = (server) => server.host.root(async (c) => (await c.get(Things, {})).pi({}, c), ctx);

async function checkNonOwner(target) {
  const as = async (server) =>
    person(server, { name: "Admin", in: [await globalWorkspace(server)], role: "admin" }, ctx);
  const page = await openPage({ ...options, as }, ctx);
  const { browser: b, server } = page;
  try {
    const base = git("rev-parse", "HEAD");
    const by = await owner(server, ctx);
    await testModelProvider(server, { workspace: await globalWorkspace(server), by, script: ["ok"] }, ctx);
    const admin = await server.client(page.as, ctx);
    const machineOwner = await server.client(by, ctx);
    await machineOwner.root(async (c) => {
      const updates = await c.get(Updates, {});
      await updates.check({ manual: true }, c);
      assert.deepEqual(updates.status.value, { phase: "available", target });
      await page.open("/");
      await b.wait(`document.body.innerText.includes("Coding")`);
      await b.click("button:not([aria-label])");
      await b.wait(`!!document.querySelector('[data-coding-rail-foot] [data-coding-inbox-entry]')`);
      await b.click("[data-coding-pi-settings]");
      await b.wait(`!!document.querySelector('[data-things-workspace-settings]')`);
      assert.equal(await b.evaluate(`!!document.querySelector('[data-coding-rail-foot] [data-phase]')`), false);
      await assert.rejects(
        admin.root(async (a) => (await a.get(Updates, {})).apply({ target }, a), ctx),
        /owner's only/i,
      );
      assert.deepEqual(updates.status.value, { phase: "available", target });
    }, ctx);
    assert.equal(git("rev-parse", "HEAD"), base);
    assert.ok(!existsSync(join(home, "attempt")));
    assert.ok(!existsSync(join(cwd, ".git/slopware-pending")));
    assert.deepEqual(b.errors, []);
    assert.deepEqual(server.errors, []);
    console.log("PASS: non-owner cannot install updates");
  } catch (error) {
    await reportFailure(page, error);
  } finally {
    await page.close(ctx);
  }
}

try {
  const { plugins } = JSON.parse(readFileSync(new URL("bundle.json", source)));
  for (const file of [
    "prepare.sh",
    "config/install-plugins.mjs",
    "bundle.json",
    "skills",
    "plugins/slopware-updater",
    ...plugins.map((name) => `plugins/${name}`),
  ]) {
    cpSync(new URL(file, source), join(cwd, "pi-roam", file), { recursive: true });
  }
  cpSync(join(cwd, "pi-roam/plugins/slopware-updater"), plugin, { recursive: true });
  git("init", "-qb", "main");
  git("remote", "add", "origin", "https://github.com/Mt1Gr/agents-native-slopware.git");
  git("add", ".");
  git("commit", "-qm", "base");
  const additions = ["skills/new", "pi-roam/skills/new-roam"];
  for (const dir of additions) {
    mkdirSync(join(cwd, dir), { recursive: true });
    writeFileSync(join(cwd, dir, "SKILL.md"), dir);
  }
  appendFileSync(
    join(cwd, "pi-roam/plugins/slopware-updater/server.ts"),
    `\nimport { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(join(home, "reloaded"))}, "yes");\n`,
  );
  git("add", ".");
  git("commit", "-qm", "update");
  const target = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", target);
  git("reset", "--hard", "HEAD^");
  writeFileSync(join(home, "git"), '#!/bin/sh\nif [ "$2" = fetch ]; then exit 0; fi\nexec /usr/bin/git "$@"\n', {
    mode: 0o755,
  });
  // openPage runs a disposable Pi, not the CLI's default server.
  writeFileSync(join(home, "pi-roam"), '#!/bin/sh\n[ "$1" = status ] && echo "  version  1.12.0"\n', { mode: 0o755 });
  writeFileSync(
    join(home, "npm"),
    '#!/bin/sh\nsleep 1\nif [ ! -e "$HOME/attempt" ]; then touch "$HOME/attempt"; exit 1; fi\n',
    { mode: 0o755 },
  );
  process.env.PATH = `${home}:${process.env.PATH}`;
  await checkNonOwner(target);
  // Keep the initial hover stable even if the automatic check runs during startup.
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const page = await openPage({ ...options, as: owner }, ctx);
  const { browser: b, server } = page;
  try {
    const workspace = await globalWorkspace(server);
    await testModelProvider(server, { workspace, by: page.as, script: ["ok"] }, ctx);
    await page.open("/");
    await b.wait(`document.body.innerText.includes("Coding")`);
    await b.click("button:not([aria-label])");
    const check = '[aria-label="Check for updates"]';
    await b.wait(`!!document.querySelector('${check}')`);
    const box = await b.box(check);
    await b.call("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    });
    await b.wait(`document.body.innerText.includes('Check for updates')`);
    assert.equal(await b.evaluate(`document.querySelector('${check}').title`), "");
    git("update-ref", "refs/remotes/origin/main", target);
    await b.click(check);
    await b.wait(`!!document.querySelector('${offer}')`);
    assert.notEqual(git("rev-parse", "HEAD"), target);
    await b.click(offer);
    await b.wait(`!!document.querySelector('[aria-label="Updating…"]')`);
    const retry = '[aria-label="Retry update"]';
    await b.wait(`!!document.querySelector('${retry}')`);
    await b.click(retry);
    await delay(11000);
    assert.equal(git("rev-parse", "HEAD"), target);
    for (const dir of additions) {
      const skill = join(home, ".config/pi/skills", dir.split("/").at(-1), "SKILL.md");
      assert.equal(readFileSync(skill, "utf8"), dir);
    }
    assert.ok(existsSync(join(home, "reloaded")));
    assert.ok(!existsSync(join(cwd, ".git/slopware-pending")));
    await b.click("[data-coding-pi-settings]");
    await b.wait(`document.querySelector('[data-personal-yolo-switch]')?.getAttribute('aria-checked') === 'false'`);
    await b.click("[data-coding-pi-settings]");
    // The checkout advanced outside Roam. The next sidebar update changes no plugin files.
    appendFileSync(
      join(cwd, "pi-roam/plugins/hover-archive/web.tsx"),
      '\ndocument.documentElement.dataset.archiveLoaded = "yes";\n',
    );
    git("commit", "-qam", "pending Archive edit");
    git("commit", "--allow-empty", "-qm", "next update");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("reset", "--hard", "HEAD^");
    const loaded = "document.documentElement.dataset.archiveLoaded === 'yes'";
    await b.wait(`!!document.querySelector('${check}')`);
    await b.click(check);
    await b.wait(`!!document.querySelector('${offer}')`);
    assert.equal(await b.evaluate(loaded), false);
    await b.click(offer);
    await b.wait(`!!document.querySelector('[aria-label="Updated"]')`);
    assert.equal(await b.evaluate(loaded), true);
    await b.wait(`!!document.querySelector('${check}')`);
    await b.click(check);
    await b.wait(`!!document.querySelector('[aria-label="No update available"]')`);
    await b.wait(`!!document.querySelector('${check}')`);
    // An external fast-forward left the standalone updater behind. Interrupt the
    // sidebar after it replaces the files, before it can reload the server facet.
    const recovered = join(home, "recovered");
    appendFileSync(
      join(cwd, "pi-roam/plugins/slopware-updater/server.ts"),
      `\nwriteFileSync(${JSON.stringify(recovered)}, "yes");\n`,
    );
    git("commit", "-qam", "uninstalled updater change");
    const block = join(home, "pause-install");
    writeFileSync(block, "");
    writeFileSync(
      join(cwd, "pi-roam/config/install-keybindings.mjs"),
      `import { existsSync } from "node:fs"; if (existsSync(${JSON.stringify(block)})) process.exit(42);`,
    );
    git("add", ".");
    git("commit", "-qm", "next release");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("reset", "--hard", "HEAD^");
    await b.click(check);
    await b.wait(`!!document.querySelector('${offer}')`);
    await b.click(offer);
    await b.wait(`!!document.querySelector('${retry}')`);
    assert.ok(readFileSync(join(plugin, "server.ts"), "utf8").includes(recovered));
    assert.ok(!existsSync(recovered));
    rmSync(block);
    await b.click(retry);
    const pending = join(cwd, ".git/slopware-pending");
    for (let i = 0; i < 200 && existsSync(pending); i++) await delay(100);
    assert.ok(!existsSync(pending), "retry must finish the rollout");
    assert.ok(existsSync(recovered), "retry must load the replaced updater");
    assert.deepEqual(b.errors, []);
    assert.deepEqual(server.errors, []);
    console.log("PASS: owner sidebar update");
  } catch (error) {
    await reportFailure(page, error);
  } finally {
    await page.close(ctx);
  }
} finally {
  process.env.HOME = HOME;
  process.env.PATH = PATH;
  rmSync(home, { recursive: true, force: true });
}
