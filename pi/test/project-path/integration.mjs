import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const project = resolve(import.meta.dirname, "../../extensions/project-path/index.ts");
const box = resolve(import.meta.dirname, "../../extensions/prompt-box/index.ts");
const omarchy = resolve(import.meta.dirname, "omarchy.ts");
for (const [name, extensions] of Object.entries({ stock: [], box: [box], path: [project], both: [project, box] })) {
  test(`${name}: Up recalls submitted prompts in order after /reload`, async t => {
    const pi = await sandbox(t, { subagents: false, extensions, prompt: "Start session" });
    const tm = (...args) => pi.tm("parent", ...args);
    const pane = () => tm("capture-pane", "-p");
    pi.start.say("Ready.");
    await until("ready", () => pane().includes("Ready."));
    for (const text of ["First prompt", "Second prompt"]) {
      tm("send-keys", text, "Enter");
      (await pi.input(text)).say(`Received ${text}.`);
      await until("reply", () => pane().includes(`Received ${text}.`));
    }
    tm("send-keys", "/reload", "Enter");
    await until("reloaded", () => pane().includes("Reloaded keybindings"));
    for (const text of ["Second prompt", "First prompt"]) {
      tm("send-keys", "Up");
      await until(`recall ${text}`, () => pane().split("Reloaded keybindings").at(-1).includes(text), 2500);
    }
  });
}

test("Project Path alone activates when switching to fullscreen without reload", async t => {
  const pi = await sandbox(t, { subagents: false, extensions: [project], settings: { tuiMode: "regular" } });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  pi.start.say("Ready.");
  await until("regular prompt", () => pane().includes("Ready."));
  assert.doesNotMatch(pane(), /^── ~ ─/m);
  tm("send-keys", "/settings", "Enter");
  await until("settings", () => pane().includes("Editor padding"));
  tm("send-keys", "TUI mode");
  await until("mode setting", () => /TUI mode +regular/.test(pane()));
  tm("send-keys", "Enter");
  await until("fullscreen", () => /TUI mode +fullscreen/.test(pane()));
  tm("send-keys", "Escape");
  await until("project border", () => /^── ~ ─/m.test(pane()), 2500);
});

for (const [name, extensions] of Object.entries({
  Pi: [project], "Prompt Box first": [box, project], "Prompt Box last": [project, box],
  "Omarchy first": [omarchy, project], "Omarchy last": [project, box, omarchy],
})) {
  test(`${name}: clicking the project toggles the worktree path without disturbing the draft`, t => checkPath(t, extensions));
}

async function checkPath(t, extensions) {
  const pi = await sandbox(t, {extensions});
  pi.start.say("Ready.");
  const repo = join(pi.dir, "emakombo");
  const path = ".herdr/worktrees/emakombo/feat-mcp-agg-orders-domain";
  const git = (...args) => execFileSync("git", ["-C", pi.dir, ...args]);
  git("init", "-q", "emakombo");
  git("-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-qm", "start");
  git("-C", repo, "worktree", "add", "-q", "-b", "feat/mcp-sku-exclusions-domain", join(pi.dir, path));
  const tm = (...args) => pi.tm("parent", ...args);
  tm("new-window", "-c", join(pi.dir, path), "pi", "--model", "fixture/fake", "--name", "IT-167");
  tm("resize-window", "-x", "140", "-y", "24");
  const pane = () => tm("capture-pane", "-p");
  const short = "── emakombo (feat/mcp-sku-exclusions-domain)";
  await until("session title", () => pane().includes(short + " • IT-167"));
  if (extensions.includes(omarchy)) {
    assert.match(pane(), /IT-167 ─\n/);
    assert.match(pane(), /42 tok\/s\nextension status/);
  }
  tm("send-keys", "keep this draft");
  await until("draft", () => pane().includes("keep this draft"));
  if (extensions.includes(box) && !extensions.includes(omarchy)) {
    assert.match(pane(), /╭─+ .*fake.* ─╮\n│ keep this draft +│\n(│ +│\n){2}╰─ 0\.0%\/.*emakombo .*IT-167 ─╯/);
  } else {
    assert.doesNotMatch(pane(), /^╭─/m);
  }
  function click(label) {
    const lines = tm("capture-pane", "-p").split("\n");
    const row = lines.findIndex(line => /^(──|╰─)/.test(line) && line.includes(label));
    const x = lines[row].indexOf(label) + 2;
    const y = 24 - lines.length + row + 1;
    tm("send-keys", "-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
  }
  click("emakombo");
  await until("expanded", () => pane().includes(`── ~/${path} (feat/mcp-sku-exclusions-domain) • IT-167`));
  click("feat/mcp-sku");
  await until("collapsed", () => pane().includes(short));
  assert.ok(!pane().includes(path));
  tm("resize-window", "-x", "48", "-y", "24");
  await until("narrow border", () => !pane().includes("IT-167") && pane().includes("emakombo"));
  click("emakombo");
  await until("wrapped path", () => pane().replaceAll("\n", "").includes(`~/${path}`));
  assert.match(pane(), /keep this draft/);
  if (extensions.includes(box) && !extensions.includes(omarchy)) {
    click("emakombo");
    await until("collapsed path", () => !pane().includes(".herdr"));
    tm("send-keys", "x".repeat(450));
    await until("scrolled draft", () => /↑ \d+ more/.test(pane()));
    click("emakombo");
    await until("expanded while scrolled", () => pane().replaceAll("\n", "").includes(`~/${path}`));
  }
}
