import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

const extensions = [resolve(import.meta.dirname, "../../extensions/prompt-box/index.ts")];

test("regular mode keeps native Subagents shortcuts below a scrolling draft", async t => {
  const pi = await sandbox(t, { extensions, settings: { tuiMode: "regular" } });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  pi.start.call("task", { name: "audit", prompt: "Review the release notes" });
  const parent = await pi.tool();
  await pi.input("Review the release notes");
  parent.say("Review started.");
  await until("active", () => pane().includes("Review started.") && pane().includes("Tasks 1 active"));
  assert.match(pane(), /^── Tasks 1 active ─+ ↓ inspect ─$/m);
  tm("send-keys", "Down");
  await until("selected", () => pane().includes("› audit"));
  assert.match(pane(), /^── Tasks 1\/1 ─+ ↑↓ select · enter view · esc back ─$/m);
  tm("send-keys", "Escape", "x".repeat(810));
  await until("scrolled", () => /↑ \d+ more/.test(pane()));
  assert.match(pane(), /↑ \d+ more[^]*\n── Tasks 1 active ─+ ↓ inspect ─/);
});

test("Subagents shares the top border with the model without adding a task header", async t => {
  const pi = await sandbox(t, { extensions });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  assert.doesNotMatch(pane(), /╭─ Tasks/);
  pi.start.call("task", { name: "audit", prompt: "Review the release notes" });
  const parent = await pi.tool();
  const run = JSON.parse(parent.input);
  const child = await pi.input("Review the release notes");
  await until("active task", () => pane().includes("Tasks 1 active"));
  assert.match(pane(), /^╭─ Tasks 1 active · ↓ inspect ─+ fake ─╮$/m);
  assert.equal(pane().match(/Tasks 1 active/g).length, 1);
  parent.say("Review started.");
  await until("parent idle", () => pane().includes("Review started."));
  tm("send-keys", "Down");
  await until("task selected", () => pane().includes("› audit"));
  assert.match(pane(), /^╭─ Tasks 1\/1 · ↑↓ select · enter view · esc back ─+ fake ─╮$/m);
  assert.match(pane(), /╰.*╯\n› audit/);
  tm("send-keys", "Escape");
  tm("resize-window", "-x", "28", "-y", "16");
  await until("compact summary", () => /^╭─ Tasks 1 active ─+ fake ─╮$/m.test(pane()));
  tm("send-keys", "x".repeat(180));
  await until("task count alongside scroll indicator", () => /^╭─ Tasks 1.*↑ 3 more ─╮$/m.test(pane()));
  tm("resize-window", "-x", "20", "-y", "16");
  await until("narrow scroll indicator", () => pane().includes("↑ 7 more"));
  assert.match(pane(), /^╭─ 1 ─+ ↑ 7 more ─╮$/m);
  tm("resize-window", "-x", "19", "-y", "16");
  await until("stock border below a narrow draft", () => /↑ \d+ more[^]*\n── Tasks 1 active ─/.test(pane()));
  tm("resize-window", "-x", "20", "-y", "16");
  tm("send-keys", "C-u");
  await until("narrow count", () => /^╭─ Tasks 1 ─+ fake ─╮$/m.test(pane()));
  tm("resize-window", "-x", "28", "-y", "16");
  child.say("All clear.");
  const done = await pi.wake(run, "completed");
  done.q.say("Review complete.");
  await until("recent task", () => pane().includes("╭─ Tasks 1 recent"));
});

test("dragging across a draft copies its text without the frame", async t => {
  const pi = await sandbox(t, { subagents: false, extensions, env: { PI_CLIPBOARD_OSC52: "1" }, settings: { fullscreenCopyOnSelect: true } });
  const tm = (...args) => pi.tm("parent", ...args);
  tm("pipe-pane", "cat > terminal");
  pi.start.say("Ready.");
  await until("ready", () => tm("capture-pane", "-p").includes("Ready."));
  tm("set-buffer", "first\n  │ second");
  tm("paste-buffer", "-p");
  const rows = await until("draft", () => {
    const pane = tm("capture-pane", "-p");
    return pane.includes("│ first") && pane.includes("│ second") && pane.split("\n");
  });
  const y = 24 - rows.length + rows.findIndex(line => line.includes("│ first")) + 1;
  tm("send-keys", "-l", `\x1b[<0;3;${y}M\x1b[<32;12;${y+1}M\x1b[<0;12;${y+1}m`);
  const encoded = await until("clipboard", () => readFileSync(resolve(pi.dir, "terminal"), "utf8").match(/\x1b\]52;c;([^\x07]+)\x07/)?.[1]);
  assert.equal(Buffer.from(encoded, "base64").toString(), "first\n  │ second");
});

test("Prompt Box alone keeps model and context visible when a scroll indicator or selector takes over", async t => {
  const pi = await sandbox(t, { subagents: false, extensions });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  pi.start.say("Ready.");
  await until("rounded prompt", () => pane().includes("Ready.") && /╰─ .*%\/128k .* ~ ─╯/.test(pane()));
  assert.equal(pane().match(/%\/128k/g).length, 1);
  tm("send-keys", "x".repeat(800));
  await until("scrolled to end", () => /↑ \d+ more/.test(pane()));
  assert.match(pane(), /%\/128k .*fake/);
  assert.equal(pane().match(/~/g).length, 1);
  tm("send-keys", "C-a");
  await until("scrolled to start", () => /↓ \d+ more/.test(pane()));
  assert.match(pane(), /%\/128k/);
  assert.equal(pane().match(/fake/g).length, 1);
  tm("send-keys", "C-e", "C-u", "/settings", "Enter");
  await until("settings", () => pane().includes("Editor padding"));
  assert.match(pane(), /%\/128k .*fake/);
});

test("switching from regular to fullscreen activates the frame without reload", async t => {
  const pi = await sandbox(t, { subagents: false, extensions, settings: { tuiMode: "regular" } });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p");
  pi.start.say("Ready.");
  await until("regular prompt", () => pane().includes("Ready."));
  assert.doesNotMatch(pane(), /╭─/);
  tm("send-keys", "/settings", "Enter");
  await until("settings", () => pane().includes("Editor padding"));
  tm("send-keys", "TUI mode");
  await until("mode setting", () => /TUI mode +regular/.test(pane()));
  tm("send-keys", "Enter");
  await until("fullscreen", () => /TUI mode +fullscreen/.test(pane()));
  tm("send-keys", "Escape");
  await until("rounded editor", () => pane().includes("╭─"));
});
