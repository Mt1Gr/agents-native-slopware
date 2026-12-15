import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { sandbox, until } from "./support/pi.mjs";

test("OSC 7501 follows a detached child through approval, failure and acknowledgement", async t => {
  const pi = await sandbox(t, {
    env: { PI_PROGRAM_STATUS: "1" },
    extensions: [resolve(import.meta.dirname, "support/approval.ts"), resolve(import.meta.dirname, "../../extensions/notify/index.ts")]
  });
  pi.tm("parent", "pipe-pane", "cat > terminal");
  pi.start.call("task", {name:"reader", prompt:"PRIVATE_TASK"});
  const parent = await pi.tool();
  const run = JSON.parse(parent.input);
  const id = "pi-tasks/" + run.id.replaceAll("-", "");
  const output = () => readFileSync(join(pi.dir, "terminal"), "utf8");
  const records = () => [...output().matchAll(/\x1b\]7501;([^\x1b]+)\x1b\\/g)]
    .map(m => m[1]).filter(body => body.includes(`id=${id}`));
  parent.say("Yielding.");
  const child = await pi.input("PRIVATE_TASK");
  child.call("read", {path:"challenge"});
  await until("permission record", () => records().at(-1)?.includes("kind=permission"));
  assert.ok(output().includes("\x1b]7501;state=done:app=pi"));
  assert.ok(!output().includes("\x1b]777;notify;"));
  pi.tm("pi-tasks", "send-keys", "-t", run.session, "Escape");
  const answer = await pi.tool();
  await until("working after dialog", () => records().at(-1)?.startsWith("state=working:"));
  answer.fail();
  const {q} = await pi.wake(run, "failed");
  q.say("Handled.");
  await until("cleared child", () => records().at(-1) === `state=clear:id=${id}`);
  const fields = `id=${id}:app=pi:title=cmVhZGVy`;
  assert.deepEqual(records(), [
    `state=working:${fields}`, `state=blocked:${fields}:kind=permission`,
    `state=working:${fields}`, `state=error:${fields}`, `state=clear:id=${id}`
  ]);
});
