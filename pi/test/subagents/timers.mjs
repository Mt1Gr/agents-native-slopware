import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { sandbox, until } from "./support/pi.mjs";

const mode = process.env.PI_TASK_LONG;
const long = { skip: mode !== "1" && mode !== "fast" && "set PI_TASK_LONG=1" };
describe("subagent deadlines", { concurrency: true }, () => {
  test("live heartbeat but no model progress for three minutes wakes the parent", long, async (t) => {
    const fast = mode === "fast";
    const pi = await sandbox(
      t,
      fast
        ? {
            extensions: [resolve(import.meta.dirname, "support/clock.ts")],
            env: { PI_TEST_EPOCH: String(Date.now()) },
          }
        : {},
    );
    const launched = Date.now();
    pi.start.call("task", { prompt: "SILENT_MODEL" });
    const response = await pi.tool();
    const run = JSON.parse(response.input);
    response.say("Yielding.");
    const child = await pi.input("SILENT_MODEL");
    const started = Date.now();
    const { q, row } = await pi.wake(run, "running", fast ? 80_000 : 200_000);
    assert.equal(row.attention, "no progress for 3 minutes");
    assert.ok(Date.now() - launched >= (fast ? 60_000 : 180_000), "Premature stall warning");
    t.diagnostic(`No progress warning after ${Date.now() - started} ms (${fast ? "3x" : "real"} clock)`);
    await pi.receipt(q, row.attention);
    child.say("The slow child still finished.");
    const done = await pi.wake(run, "completed");
    await pi.receipt(done.q, done.row.text);
    await pi.ack(run);
  });

  test("60 second wait timeout returns control without terminating the child", long, async (t) => {
    const pi = await sandbox(t);
    pi.start.call("task", { prompt: "SLOW_JOB" });
    const response = await pi.tool();
    const run = JSON.parse(response.input);
    const child = await pi.input("SLOW_JOB");
    const started = Date.now();
    response.call("task_status", { action: "wait-all", ids: [run.id] });
    const timed = await pi.next("bounded wait", (r) => r.role === "tool", 72_000);
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 60_000);
    assert.equal(JSON.parse(timed.input)[0].state, "running");
    await pi.receipt(timed, "Wait returned after " + elapsed + " ms, child still running.");
    child.say("Done after wait.");
    const { q, row } = await pi.wake(run, "completed");
    await pi.receipt(q, row.text);
  });

  test("blocked child event loop → heartbeat warning → same child recovers", async (t) => {
    const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "support/freeze.ts")] });
    pi.start.call("task", { prompt: "WAIT_FOR_CONTINUE" });
    const response = await pi.tool();
    const run = JSON.parse(response.input);
    assert.equal(run.state, "starting");
    response.say("Yielding.");
    const child = await pi.input("WAIT_FOR_CONTINUE");
    child.call("read", { path: "blocked" });
    await until("child blocked in tool", () => existsSync(join(pi.dir, "blocked")));
    pi.record("blocked", { id: run.id });
    const started = Date.now();
    try {
      const { q, row } = await pi.wake(run, "running", 42_000);
      assert.equal(row.attention, "missing heartbeat");
      t.diagnostic("Heartbeat warning after " + (Date.now() - started) + " ms");
      await pi.receipt(q, row.attention);
    } finally {
      writeFileSync(join(pi.dir, "release"), "resume");
    }
    const continued = await pi.tool();
    assert.match(continued.input, /^\d+$/);
    continued.say("Recovered without relaunching.");
    const { q, row } = await pi.wake(run, "completed");
    assert.equal(row.text, "Recovered without relaunching.");
    await pi.receipt(q, row.text);
    await pi.ack(run);
    assert.deepEqual(pi.runIds(), [run.id]);
  });
});
