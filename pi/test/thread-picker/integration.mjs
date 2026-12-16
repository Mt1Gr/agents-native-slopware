import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { test } from "node:test";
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
  const repo = join(pi.dir, "billing");
  const worktree = join(pi.dir, "invoice-worktree");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-qm", "start"]);
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "fix/tax", worktree]);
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
  assert.match(pane(), /Invoice rounding +billing +fix\/tax +now/);
  assert.ok(!pane().includes(past.getSessionId().slice(-8)));
  const invoice = pi.tm("parent", "capture-pane", "-ep", "-t", "main").split("\n").find(row => row.includes("Invoice rounding"));
  assert.doesNotMatch(invoice, /\x1b\[1[;m]/);
  assert.doesNotMatch(pane(), /[●○] (Review the release|Child task|New session)/);
  pi.tm("parent", "resize-window", "-t", "main", "-x", "44", "-y", "24");
  await until("compact project", () => /Invoice rounding +billing *$/m.test(pane()));
  pi.tm("parent", "resize-window", "-t", "main", "-x", "80", "-y", "24");
  await until("branch restored", () => pane().includes("fix/tax"));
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
