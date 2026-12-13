import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("Pi notifies only after settling and strips terminal controls", async t => {
  const pi = await sandbox(t, {extensions: [resolve(import.meta.dirname, "../../extensions/notify/index.ts")]});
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
