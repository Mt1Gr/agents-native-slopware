import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inventory, pending } from "../../extensions/subagents/runtime/runs.ts";
import { finish, save } from "../../extensions/subagents/runtime/store.ts";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "supervision-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = randomUUID();
  const dir = join(root, id);
  mkdirSync(dir);
  save(dir, "job", { id, session: id, started: 0 });
  return { dir, inspect: (now, live = new Set([id])) => inventory(root, live, now) };
}

test("a second supervisor defers crash detection only while stop is pending", (t) => {
  const { dir, inspect } = fixture(t);
  save(dir, "stopping", 10000);
  assert.equal(inspect(10500, new Set())[0].result, undefined);
  assert.equal(inspect(20000, new Set())[0].result.state, "interrupted");
});

test("an abandoned stop retains the original failure across shutdown", (t) => {
  const { dir, inspect } = fixture(t);
  const now = Date.now();
  save(dir, "stopping", now);
  finish(dir, "failed", "provider error");
  assert.equal(inspect(now, new Set())[0].result, undefined);
  finish(dir, "interrupted", "shutdown");
  assert.equal(inspect(now + 10000, new Set())[0].result.text, "provider error");
});

test("a responsive but stalled child wakes the parent without being killed", (t) => {
  const { dir, inspect } = fixture(t);
  save(dir, "pulse", { heartbeat: 181000, progress: 1000, tool: "bash" });
  assert.equal(inspect(181000)[0].attention, undefined);
  const stalled = inspect(181001);
  const [notice] = pending(stalled, []);
  assert.equal(notice.item.state, "running");
  assert.equal(notice.item.attention, "no progress for 3 minutes");
  const message = { type: "custom_message", customType: "pi-tasks", details: { keys: [notice.key] } };
  assert.deepEqual(pending(stalled, [message]), [notice]);
  assert.deepEqual(pending(stalled, [message, { type: "message", message: { role: "assistant" } }]), []);
  assert.deepEqual(pending(stalled, []), []);
  assert.match(inspect(240000)[0].attention, /heartbeat/);
  finish(dir, "completed", "done");
  assert.equal(pending(inspect(250000), [])[0].item.text, "done");
});

test("only an answered, successful task_status result acknowledges the exact outcome", (t) => {
  const { dir, inspect } = fixture(t);
  finish(dir, "interrupted", "lost");
  const runs = inspect(1000);
  const [notice] = pending(runs, []);
  const { id, state } = notice.item;
  const status = { role: "toolResult", toolName: "task_status", isError: false, details: [{ id, state }] };
  const entry = (message) => ({ type: "message", message });
  const answer = entry({ role: "assistant", stopReason: "stop" });
  assert.deepEqual(pending(runs, [answer, entry(status)]), [notice]);
  assert.deepEqual(pending(runs, [entry(status), entry({ role: "assistant", stopReason: "error" })]), [notice]);
  for (const override of [
    { isError: true },
    { toolName: "task" },
    { details: undefined, content: [{ type: "text", text: JSON.stringify(status.details) }] },
    { details: [{ id: id.slice(0, 8), state }] },
    { details: [{ id, state: "running", attention: "missing heartbeat" }] },
    { details: [{ id, state: "starting" }] },
    { details: [{ id, state: "failed" }] },
  ])
    assert.deepEqual(pending(runs, [entry({ ...status, ...override }), answer]), [notice]);
  assert.deepEqual(pending(runs, [entry(status), answer]), []);
  assert.deepEqual(pending(runs, []), []);
});

test("only edits before the first response invalidate task_status delivery", (t) => {
  const { dir, inspect } = fixture(t);
  finish(dir, "completed", "done");
  const runs = inspect(1000);
  const [notice] = pending(runs, []);
  const status = {
    id: "status",
    type: "message",
    message: { role: "toolResult", toolName: "task_status", isError: false, details: [notice.item] },
  };
  const answer = { type: "message", message: { role: "assistant", stopReason: "stop" } };
  const error = { type: "message", message: { role: "assistant", stopReason: "error" } };
  const omit = { type: "context_edit", targetId: status.id, replacement: null };
  const replace = { ...omit, replacement: { content: [{ type: "text", text: "redacted" }] } };
  assert.deepEqual(pending(runs, [status, omit, answer]), [notice]);
  assert.deepEqual(pending(runs, [status, replace, error, answer]), [notice]);
  assert.deepEqual(pending(runs, [status, { ...omit, targetId: "other" }, answer, replace, answer]), []);
});

test("explicit abort does not restart a cancelled turn after task_status", (t) => {
  const { dir, inspect } = fixture(t);
  finish(dir, "completed", "done");
  const runs = inspect(1000);
  const [notice] = pending(runs, []);
  assert.deepEqual(
    pending(runs, [
      {
        id: "status",
        type: "message",
        message: { role: "toolResult", toolName: "task_status", isError: false, details: [notice.item] },
      },
      { type: "context_edit", targetId: "status", replacement: null },
      { type: "message", message: { role: "assistant", stopReason: "aborted" } },
    ]),
    [],
  );
});

test("late child shutdown does not overwrite success", (t) => {
  const { dir, inspect } = fixture(t);
  assert.equal(finish(dir, "completed", "first"), true);
  assert.equal(finish(dir, "interrupted", "late"), false);
  assert.equal(inspect(1000)[0].result.text, "first");
});
