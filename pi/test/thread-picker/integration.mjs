import assert from "node:assert/strict";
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
  const past = SessionManager.create("/work/billing", join(pi.dir, "sessions", "billing"));
  past.appendMessage({ role: "user", content: "Private transcript text", timestamp: Date.now() });
  past.appendMessage({ role: "assistant", content: [{type: "text", text: "Done"}], timestamp: Date.now() });
  past.appendSessionInfo("Invoice rounding");

  const task = join(pi.dir, "tasks", pi.id, randomUUID());
  pi.tm("parent", "new-session", "-d", "-s", "child", "-e", `PI_TASK_RUN=${task}`,
    "pi", "--session-dir", task, "--name", "Child task", "--model", "fixture/fake", "Review child task");
  (await pi.input("Review child task")).say("Checked.");
  keys("Compare @@");
  await until("live first", () => /● Check deployment.*○ Invoice rounding/s.test(pane()));
  assert.doesNotMatch(pane(), /[●○] (Review the release|Child task|New session)/);
  keys("invr");
  await until("fuzzy filter", () => pane().includes("Invoice rounding") && !pane().includes("Check deployment"));
  keys("Enter", "with @@");
  await until("second picker", () => pane().includes("● Check deployment"));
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
