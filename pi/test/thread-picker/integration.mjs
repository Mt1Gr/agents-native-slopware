import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("@@ puts open Pi sessions before history and inserts references without sending", async t => {
  const pi = await sandbox(t, { subagents: false, prompt: "Review the release",
    extensions: ["skill-picker", "thread-picker"].map(name => resolve(import.meta.dirname, `../../extensions/${name}/index.ts`)),
  });
  const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
  const keys = (...args) => pi.tm("parent", "send-keys", "-t", "main", ...args);
  pi.start.say("Ready.");
  await until("ready", () => pane().includes("Ready."));
  const peer = randomUUID();
  pi.tm("parent", "new-session", "-d", "-s", "peer", "pi", "--session-id", peer, "--model", "fixture/fake", "Check deployment");
  (await pi.input("Check deployment")).say("Checks passed.");
  await until("peer ready", () => pi.tm("parent", "capture-pane", "-p", "-t", "peer").includes("Checks passed."));
  const repo = join(pi.dir, "billing_service");
  const worktree = join(pi.dir, "invoice-worktree");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-qm", "start"]);
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "fix/tax-rounding", worktree]);
  const past = SessionManager.create(worktree, join(pi.dir, "sessions", "billing"));
  past.appendMessage({ role: "user", content: "Private transcript text", timestamp: Date.now() });
  past.appendMessage({ role: "assistant", content: [{type: "text", text: "Done"}], timestamp: Date.now() });
  past.appendSessionInfo("Invoice rounding");

  const task = join(pi.dir, "tasks", pi.id, randomUUID());
  pi.tm("parent", "new-session", "-d", "-s", "child", "-e", `PI_TASK_RUN=${task}`,
    "pi", "--session-dir", task, "--name", "Child task", "--model", "fixture/fake", "Review child task");
  (await pi.input("Review child task")).say("Checked.");
  keys("Compare @@");
  await until("live first", () => /● Check deployment.*○ Invoice rounding/s.test(pane()));
  assert.match(pane(), /Invoice rounding +billing_service  fix\/tax-rounding +now/);
  pi.tm("parent", "resize-window", "-t", "main", "-x", "260", "-y", "32");
  await until("wide list", () => pane().includes("─".repeat(100)) && pane().includes("F2 preview"));
  assert.match(pane(), /Invoice rounding {2,64}billing_service  fix\/tax-rounding +now/);
  assert.ok(!pane().includes(past.getSessionId().slice(-8)));
  const invoice = pi.tm("parent", "capture-pane", "-ep", "-t", "main").split("\n").find(row => row.includes("Invoice rounding"));
  assert.doesNotMatch(invoice, /\x1b\[1[;m]/);
  assert.doesNotMatch(pane(), /[●○] (Review the release|Child task|New session)/);
  pi.tm("parent", "resize-window", "-t", "main", "-x", "44", "-y", "24");
  await until("compact project", () => /Invoice rounding +now.*\n.*billing_service · fix\/tax-rounding/.test(pane()));
  keys("Down", "F2");
  await until("compact exchange", () => pane().includes("Private transcript text") && pane().includes("Done"));
  assert.ok(!pane().includes("Check deployment"));
  keys("F2");
  await until("return to selected row", () => pane().includes("› ○ Invoice rounding"));
  pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "24");
  await until("branch restored", () => /Invoice rounding +billing_service  fix\/tax-rounding/.test(pane()));
  keys("invr");
  await until("fuzzy filter", () => pane().includes("Invoice rounding") && !pane().includes("Check deployment"));
  keys("Enter", "with @@");
  await until("second picker", () => pane().includes("● Check deployment"));
  keys(peer);
  await until("search by hidden ID", () => pane().includes("● Check deployment") && !pane().includes("Invoice rounding"));
  keys("Tab", "please", "Enter");
  const request = await pi.next("mentions", () => true);
  const messages = JSON.stringify(request.messages);
  assert.ok(messages.includes(`Compare @pi:${past.getSessionId()} with @pi:${peer} please`));
  assert.ok(messages.includes(past.getSessionFile()));
  assert.ok(!messages.includes("Private transcript text"));
  request.say("Compared.");
  await until("compared", () => pane().includes("Compared."));
  pi.tm("parent", "send-keys", "-t", "peer", "C-d");
  await until("peer exited", () => !pi.tm("parent", "list-sessions").includes("peer"));
  keys("@@");
  await until("closed peer returns to history", () => /○ Invoice rounding.*○ Check deployment/s.test(pane()));
});

test("@@ follows the selected live exchange without moving the selection or sending preview text", async t => {
  const pi = await sandbox(t, { subagents: false, settings: {tuiMode: "fullscreen"}, prompt: "Parent draft",
    extensions: ["thread-picker", "project-path", "prompt-box"].map(name => resolve(import.meta.dirname, `../../extensions/${name}/index.ts`)),
  });
  const tm = (...args) => pi.tm("parent", ...args);
  const keys = (...args) => tm("send-keys", "-t", "main", ...args);
  const pane = () => tm("capture-pane", "-p", "-t", "main");
  const see = text => until(text, () => pane().includes(text));
  const resize = width => tm("resize-window", "-t", "main", "-x", String(width), "-y", "24");
  pi.start.say("Ready.");
  await see("Ready.");
  resize(120);
  const peer = randomUUID();
  tm("new-session", "-d", "-s", "peer", "pi", "--session-id", peer, "--model", "fixture/fake", "--name", "Deploy", "Check staging");
  (await pi.input("Check staging")).say("Previous response");
  await until("peer ready", () => tm("capture-pane", "-p", "-t", "peer").includes("Previous response"));
  const past = SessionManager.create(pi.dir, join(pi.dir, "sessions", "saved"));
  past.appendMessage({role: "user", content: "Policy", timestamp: Date.now()});
  past.appendMessage({role: "assistant", content: [{type: "text", text: "Saved response"}], timestamp: Date.now()});
  keys("Compare @@");
  await see("› ● Deploy");
  assert.match(pane(), /F2 preview/);
  assert.doesNotMatch(pane(), /Previous response/);
  keys("F2");
  await see("Previous response");
  keys("p");
  await see("› p");
  tm("send-keys", "-t", "peer", "Check production", "Enter");
  const reply = await pi.input("Check production");
  reply.think("Hidden reasoning");
  reply.stream("First chunk");
  await see("First chunk");
  assert.match(pane(), /› ● Deploy.*Check production.*Pi · writing/s);
  assert.doesNotMatch(pane(), /Hidden reasoning|Previous response/);
  keys("Down");
  await see("Saved response");
  reply.stream(" still streaming");
  resize(119);
  await see("F2 preview");
  assert.ok(!pane().includes("Saved response"));
  resize(120);
  await see("Saved response");
  assert.ok(pane().includes("› ○ Policy"));
  keys("Up");
  await see("First chunk still streaming");
  reply.say(" finished");
  await see("First chunk still streaming finished");
  assert.doesNotMatch(pane(), /writing|Hidden reasoning/);
  keys("F2");
  await see("F2 preview");
  assert.doesNotMatch(pane(), /First chunk/);
  keys("Escape");
  await until("draft restored", () => !pane().includes("Mention thread") && /^│ Compare +│$/m.test(pane()));
  keys("@@");
  await see("› ● Deploy");
  assert.match(pane(), /F2 preview/);
  keys("F2", "zzzzzzzzzz");
  await see("No matching threads");
  keys("Enter", "C-u");
  await see("First chunk");
  keys("Tab", "now", "Enter");
  const request = await pi.next("mention", () => true);
  assert.ok(JSON.stringify(request.messages).includes(`Compare @pi:${peer} now`));
  assert.doesNotMatch(JSON.stringify(request.messages), /First chunk|Saved response|Hidden reasoning/);
  request.say("Done.");
});

test("@@ keeps a short preview readable and the selected session stable when a peer joins", async t => {
  const pi = await sandbox(t, { subagents: false, settings: {tuiMode: "fullscreen"},
    extensions: [resolve(import.meta.dirname, "../../extensions/thread-picker")],
  });
  const tm = (...args) => pi.tm("parent", ...args);
  const keys = (...args) => tm("send-keys", "-t", "main", ...args);
  const pane = () => tm("capture-pane", "-p", "-t", "main");
  pi.start.say("Ready.");
  await until("ready", () => pane().includes("Ready."));
  tm("resize-window", "-t", "main", "-x", "80", "-y", "15");
  const past = SessionManager.create(pi.dir, join(pi.dir, "sessions", "saved"));
  past.appendMessage({role: "user", content: "Which runtime?", timestamp: Date.now()});
  past.appendMessage({role: "assistant", content: [{type: "text", text: "Standalone binary"}], timestamp: Date.now()});
  keys("Compare @@");
  await until("history", () => pane().includes("› ○ Which runtime?"));
  keys("F2");
  await until("short preview", () => pane().includes("F2 list") && pane().includes("Standalone binary"), 3000);
  assert.match(pane(), /Which runtime\?/);
  keys("F2");
  tm("new-session", "-d", "-s", "peer", "pi", "--model", "fixture/fake", "Review runtime");
  (await pi.input("Review runtime")).say("Checked");
  await until("new live peer above selection", () => /● Review runtime.*› ○ Which runtime\?/s.test(pane()), 3000);
  assert.equal(pane().match(/●/g)?.length, 1);
  keys("Enter");
  await until("original selection inserted", () => pane().includes(`Compare @pi:${past.getSessionId()}`));
  keys("@@");
  await until("select new peer", () => pane().includes("› ● Review runtime"));
  const pid = tm("display-message", "-p", "-t", "peer", "#{pane_pid}");
  const {id, path} = JSON.parse(readFileSync(join(pi.dir, "thread-picker", pid), "utf8"));
  tm("send-keys", "-t", "peer", "C-d");
  await until("peer saved", () => pane().includes("› ○ Review runtime"), 3000);
  keys("Enter", "Enter");
  const request = await pi.input("Pi sessions:");
  const refs = JSON.parse(request.input.slice("Pi sessions: ".length));
  assert.deepEqual(refs.find(ref => ref.id === id), {id, live: false, transcript: path});
  assert.doesNotMatch(JSON.stringify(request.messages), /Review runtime|Checked/);
  request.say("Done.");
});

test("@@ previews the question after a long skill expansion, live and saved", async t => {
  const pi = await sandbox(t, { subagents: false, settings: {skills: [resolve(import.meta.dirname, "../../../.agents/skills/designing-pi-tui")]},
    extensions: ["skill-picker", "thread-picker"].map(name => resolve(import.meta.dirname, `../../extensions/${name}`)),
  });
  const tm = (...args) => pi.tm("parent", ...args);
  const pane = () => tm("capture-pane", "-p", "-t", "main");
  pi.start.say("Ready.");
  await until("ready", () => pane().includes("Ready."));
  tm("resize-window", "-t", "main", "-x", "120", "-y", "24");
  tm("new-session", "-d", "-s", "peer", "pi", "--model", "fixture/fake", "Review layout");
  (await pi.input("Review layout")).say("Ready to review.");
  await until("peer ready", () => tm("capture-pane", "-p", "-t", "peer").includes("Ready to review."));
  tm("send-keys", "-t", "main", "@@", "F2");
  await until("preview", () => pane().includes("Ready to review."));
  tm("send-keys", "-t", "peer", "$designing-pi-tui Is this readable?", "Enter");
  const reply = await pi.input("Is this readable?");
  assert.ok(reply.input.indexOf("Is this readable?") > 2000);
  reply.say("Keep the labels short.");
  for (const state of ["●", "○"]) {
    if (state === "○") tm("send-keys", "-t", "peer", "C-d");
    await until(`${state} preview`, () => pane().includes(`${state} Review layout`) && pane().includes("Keep the labels short."), 3000);
    assert.match(pane(), /Is this readable\?/);
    assert.doesNotMatch(pane(), /<skill|SKILL.md/);
  }
});

test("Pi survives losing its preview directory during streaming and cleans abandoned snapshots", async t => {
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/thread-picker")] });
  const dir = join(pi.dir, "thread-picker");
  const pane = () => pi.tm("parent", "capture-pane", "-p", "-t", "main");
  renameSync(dir, dir + ".offline");
  pi.start.stream("Still here");
  await until("streaming", () => pane().includes("Still here"));
  await wait(350); // Let the deferred snapshot run before finishing the turn.
  pi.start.say(" and finished");
  await until("completed", () => pane().includes("Still here and finished"));
  renameSync(dir + ".offline", dir);
  const abandoned = join(dir, "2147483647.tmp");
  const active = join(dir, `${process.pid}.tmp`);
  writeFileSync(abandoned, "stale");
  writeFileSync(active, "active");
  pi.tm("parent", "send-keys", "-t", "main", "@@");
  await until("stale snapshot removed", () => !existsSync(abandoned), 3000);
  assert.ok(existsSync(active));
});
