import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";
import notify from "../../extensions/notify/index.ts";

test("Notify defers to direct Herdr and Rex sessions but keeps the fallback behind tmux", (t) => {
  const original = process.env;
  t.after(() => {
    process.env = original;
  });
  const sendsPreview = (env) => {
    process.env = env;
    const handlers = new Map();
    notify({ on: (name, fn) => handlers.set(name, fn) });
    return handlers.has("agent_settled");
  };
  for (const env of [{ HC_TERMINAL_ID: "t1" }, { REX_BLOCK: "b1" }]) {
    assert.equal(sendsPreview(env), false);
    assert.equal(sendsPreview({ ...env, TMUX: "nested" }), true);
    assert.equal(sendsPreview({ ...env, PI_PROGRAM_STATUS: "0" }), true);
  }
  assert.equal(sendsPreview({ PI_NOTIFY: "never" }), false);
  assert.equal(sendsPreview({ PI_TASK_RUN: "child", PI_NOTIFY: "always" }), false);
});

test("Pi notifies only after settling and strips terminal controls", async (t) => {
  const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "../../extensions/notify/index.ts")] });
  const log = join(pi.dir, "terminal");
  pi.tm("parent", "pipe-pane", "cat > terminal");
  const notifications = () => {
    if (!existsSync(log)) return [];
    return readFileSync(log, "utf8").match(/\x1b\]777;notify;[^\x07]*\x07/g) ?? [];
  };
  pi.tm("parent", "send-keys", "One more thing", "M-Enter");
  await until("follow-up queued", () => pi.tm("parent", "capture-pane", "-p").includes("Follow-up: One more thing"));
  pi.start.say("Not finished yet.");
  const followUp = await pi.input("One more thing");
  assert.deepEqual(notifications(), []);
  followUp.say("Finished\nwork\x07\x1b]bad");
  await until("notification", () => notifications().length);
  assert.deepEqual(notifications(), ["\x1b]777;notify;π;Finished work ]bad\x07"]);
});

test("PI_NOTIFY=always keeps previews alongside native program status", async (t) => {
  const pi = await sandbox(t, {
    env: { PI_PROGRAM_STATUS: "1", PI_NOTIFY: "always" },
    extensions: [resolve(import.meta.dirname, "../../extensions/notify/index.ts")],
  });
  pi.tm("parent", "pipe-pane", "cat > terminal");
  pi.start.say("Finished.");
  const log = join(pi.dir, "terminal");
  await until("both reports", () => {
    if (!existsSync(log)) return false;
    const output = readFileSync(log, "utf8");
    return output.includes("\x1b]777;notify;π;Finished.\x07") && output.includes("\x1b]7501;state=done:app=pi");
  });
});
