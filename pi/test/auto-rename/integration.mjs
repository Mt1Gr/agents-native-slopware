import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("Pi names the session before the first reply and /auto-rename uses the conversation", async t => {
  const pi = await sandbox(t, {
    subagents: false, prompt: "Fix login",
    extensions: [resolve(import.meta.dirname, "../../extensions/auto-rename/index.ts")],
  });
  const send = text => pi.tm("parent", "send-keys", text, "Enter");
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  const second = await pi.input("Fix login");
  const [agent, title] = pi.start.names.length ? [pi.start, second] : [second, pi.start];
  assert.deepEqual(title.names, []);
  assert.equal(title.model, agent.model);
  title.say('"Fix login after the session token expires"');
  await until("automatic name", () => pane().includes("Fix login after the session token expires"));
  agent.say("Fixed token expiry.");
  await until("first reply", () => pane().includes("Fixed token expiry."));

  send("Add tests");
  (await pi.input("Add tests")).say("Tests added.");
  await until("second reply", () => pane().includes("Tests added."));
  send("/model fixture/alternate");
  await until("model switch", () => pane().includes("alternate"));
  send("/auto-rename");
  const updated = await pi.input("Add tests");
  assert.equal(updated.model, "alternate");
  assert.match(updated.input, /Fix login/);
  assert.match(updated.input, /Fixed token expiry/);
  assert.match(updated.input, /Tests added/);
  updated.say("Login regression tests");
  await until("explicit rename", () => pane().includes("Session named: Login regression tests"));
  assert.equal(pi.queue.length, 0);
});
