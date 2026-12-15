import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const project = resolve(import.meta.dirname, "../../extensions/project-path/index.ts");
const omarchy = resolve(import.meta.dirname, "omarchy.ts");
for (const [name, extensions] of Object.entries({Pi: [project], "Omarchy first": [omarchy, project], "Omarchy last": [project, omarchy]})) {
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
  function click(label) {
    const lines = tm("capture-pane", "-p").split("\n");
    const row = lines.findIndex(line => line.startsWith("──") && line.includes(label));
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
}
