import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "../subagents/support/pi.mjs";

test("Pi routes Python through uv in codemode and notifies only after settling", async t => {
  const pi = await sandbox(t, {extensions: [resolve(import.meta.dirname, "../../workflows")]});
  const log = join(pi.dir, "terminal");
  pi.tm("parent", "pipe-pane", "cat > terminal");
  writeFileSync(join(pi.dir, "uv"), '#!/bin/sh\nprintf "<%s>" "$@"\n', {mode: 0o755});
  const command = `export PATH="$PWD:$PATH"; python3 -c 'print(1)' 'pip' 'two words'`;
  pi.start.call("codemode", {code: `return await tools.bash({command:${JSON.stringify(command)}})`});
  const result = await pi.tool();
  assert.match(result.input, /<run><python><-c><print\(1\)><pip><two words>/);
  result.call("bash", {command: "python -m pip --version"});
  const blocked = await pi.tool();
  assert.match(blocked.input, /Use uv add/);
  const notifications = () => {
    if (!existsSync(log)) return [];
    return readFileSync(log, "utf8").match(/\x1b\]777;notify;[^\x07]*\x07/g) ?? [];
  };
  pi.tm("parent", "send-keys", "One more thing", "M-Enter");
  await until("follow-up queued", () => pi.tm("parent", "capture-pane", "-p").includes("Follow-up: One more thing"));
  blocked.say("Not finished yet.");
  const followUp = await pi.input("One more thing");
  assert.deepEqual(notifications(), []);
  followUp.say("Finished\nwork\x07\x1b]bad");
  await until("notification", () => notifications().length);
  assert.deepEqual(notifications(), ["\x1b]777;notify;π;Finished work ]bad\x07"]);
});
