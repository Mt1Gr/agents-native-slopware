import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { sandbox, until } from "./support/pi.mjs";

async function delegate(pi, request, params) {
  request.call("task", params);
  const response = await pi.tool();
  const run = JSON.parse(response.input);
  assert.equal(run.state, "starting");
  return { run, response };
}

async function restoreParent(pi, answer) {
  pi.parent();
  await until("restored parent answer", () => pi.tm("parent", "capture-pane", "-p", "-t", "main").includes(answer));
}

describe("subagent behavior", { concurrency: 3 }, () => {
  test("task → actual child read → wake → parent write; no duplicate after restart", async (t) => {
    const pi = await sandbox(t);
    const nonce = randomUUID();
    writeFileSync(join(pi.dir, "challenge"), nonce);
    const { run, response } = await delegate(pi, pi.start, { prompt: "READ_NONCE", name: "reader" });
    response.say("Yielding.");
    const child = await pi.input("READ_NONCE");
    assert.ok(!JSON.stringify(child.messages).includes(pi.id));
    assert.equal(child.model, "fake");
    assert.ok(!child.names.includes("task"));
    child.call("read", { path: "challenge" });
    const data = await pi.tool();
    assert.equal(data.input, nonce);
    data.say(data.input);
    const { q, row } = await pi.wake(run, "completed");
    assert.equal(row.text, nonce);
    await pi.receipt(q, row.text);
    await pi.ack(run);
    pi.tm("parent", "kill-session", "-t", "main");
    pi.parent();
    await sleep(4500);
    assert.equal(pi.queue.length, 0);
    assert.equal(pi.tm("parent", "list-sessions", "-F", "#{session_name}"), "main");
  });

  test("detached Pi does not inherit a Herdr pane from an existing tmux server", async (t) => {
    const pi = await sandbox(t);
    pi.tm("pi-tasks", "new-session", "-d", "-s", "existing");
    for (const [key, value] of Object.entries({
      HERDR_ENV: "1",
      HERDR_PANE_ID: "w1:p1",
      HERDR_SOCKET_PATH: "/fixture.sock",
    })) {
      pi.tm("pi-tasks", "set-environment", "-g", key, value);
    }
    const { run, response } = await delegate(pi, pi.start, { prompt: "CHECK_PANE" });
    response.say("Yielding.");
    const child = await pi.input("CHECK_PANE");
    child.call("bash", {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: Inspect the child shell's environment.
      command: 'printf "%s" "${PI_TASK_RUN##*/}:${HERDR_ENV+set}:${HERDR_PANE_ID+set}:${HERDR_SOCKET_PATH+set}"',
    });
    const data = await pi.tool();
    assert.equal(data.input, run.id + ":::");
    data.say("Checked.");
    assert.equal((await pi.result(run)).state, "completed");
  });

  test("SIGKILL without child cleanup → parent detects loss and writes recovery receipt", async (t) => {
    const pi = await sandbox(t);
    const { run, response } = await delegate(pi, pi.start, { prompt: "STALL_TEST" });
    response.say("Yielding.");
    await pi.input("STALL_TEST");
    pi.signal(run, "SIGKILL");
    const { q, row } = await pi.wake(run, "interrupted");
    assert.match(row.text, /disappeared without a result/);
    await pi.receipt(q, row.id + " " + row.state);
    await pi.ack(run);
  });

  test("parent gone during completion → restart same Pi session → recover exactly one result", async (t) => {
    const pi = await sandbox(t);
    const { run, response } = await delegate(pi, pi.start, { prompt: "OUTLIVE_PARENT" });
    response.say("Yielding.");
    const child = await pi.input("OUTLIVE_PARENT");
    pi.tm("parent", "kill-session", "-t", "main");
    await sleep(500);
    assert.throws(() => pi.tm("parent", "has-session", "-t", "main"));
    child.say("Finished while parent was gone.");
    assert.equal((await pi.result(run)).state, "completed");
    assert.equal(pi.queue.length, 0);
    pi.parent();
    const { q, row } = await pi.wake(run, "completed");
    assert.equal(row.text, "Finished while parent was gone.");
    await pi.receipt(q, row.text);
    await pi.ack(run);
    assert.deepEqual(pi.runIds(), [run.id]);
  });

  test("child provider rejects request → parent receives failure, not success", async (t) => {
    const pi = await sandbox(t);
    const { run, response } = await delegate(pi, pi.start, { prompt: "REFUSE_THIS" });
    response.say("Yielding.");
    (await pi.input("REFUSE_THIS")).fail();
    const { q, row } = await pi.wake(run, "failed");
    assert.match(row.text, /fixture refused request/);
    await pi.receipt(q, row.state + " " + row.text);
  });

  test("codemode calls both tools; fork inherits parent; resume retains model, session and history", async (t) => {
    const pi = await sandbox(t);
    pi.start.call("codemode", {
      code: 'return await tools.task({prompt:"FORK_TASK", context:"fork", model:"fixture/alternate"})',
    });
    const response = await pi.tool();
    assert.match(response.input, /Script completed/);
    const run = JSON.parse(response.input.slice(response.input.indexOf("{")));
    assert.equal(run.model, "fixture/alternate");
    response.say("Yielding.");
    const child = await pi.input("FORK_TASK");
    assert.equal(child.model, "alternate");
    assert.ok(JSON.stringify(child.messages).includes("PARENT_TEST_" + pi.id));
    const nonce = randomUUID();
    child.say(nonce);
    const first = await pi.wake(run, "completed");
    assert.notEqual(first.row.childId, pi.id);
    const resumed = await delegate(pi, first.q, { prompt: "CONTINUE_TASK", resume: run.id });
    assert.notEqual(resumed.run.id, run.id);
    resumed.response.say("Yielding.");
    const next = await pi.input("CONTINUE_TASK");
    assert.equal(next.model, "alternate");
    assert.ok(JSON.stringify(next.messages).includes(nonce));
    next.say("FOLLOWUP");
    const second = await pi.wake(resumed.run, "completed");
    assert.equal(second.row.childId, first.row.childId);
    second.q.call("codemode", { code: "return await tools.task_status({})" });
    const status = await pi.tool();
    assert.match(status.input, /Script completed/);
    assert.ok(status.input.includes(nonce) && status.input.includes("FOLLOWUP"));
    await pi.receipt(status, "Fork and resume verified: " + second.row.childId);
  });

  test("eight concurrent children; cap, wait-any, stop and answered wait-all stay quiet across restart", async (t) => {
    const pi = await sandbox(t);
    let request = pi.start;
    const runs = [];
    for (let i = 0; i < 8; i++) {
      const { run, response } = await delegate(pi, request, { name: "worker" + i, prompt: "WORK_" + i });
      runs.push(run);
      request = response;
    }
    const children = await Promise.all(runs.map((_, i) => pi.input("WORK_" + i)));
    const sessions = pi.tm("pi-tasks", "list-sessions", "-F", "#{session_name}").split("\n");
    assert.deepEqual(sessions.sort(), runs.map((r) => r.session).sort());
    pi.record("concurrent-sessions", { sessions });
    request.call("task", { prompt: "SHOULD_NOT_RUN" });
    const rejected = await pi.tool();
    assert.match(rejected.input, /Eight tasks active/);
    assert.equal(pi.runIds().length, 8);

    const ids = runs.map((r) => r.id);
    rejected.call("task_status", { action: "wait-any", ids });
    await sleep(500);
    assert.equal(pi.queue.length, 0);
    children[2].say("first response");
    const any = await pi.tool();
    const early = JSON.parse(any.input);
    assert.deepEqual(
      early.filter((r) => r.state === "completed").map((r) => r.id),
      [ids[2]],
    );
    assert.equal(early.filter((r) => r.state === "running").length, 7);

    any.call("task_status", { action: "stop", ids: [ids[3]] });
    const stopped = await pi.tool();
    assert.equal(JSON.parse(stopped.input).state, "stopped");
    stopped.call("task_status", { action: "wait-all", ids });
    for (const child of children.slice(4)) child.say("Done");
    children[0].say("A");
    await sleep(1200);
    assert.equal(pi.queue.length, 0);
    children[1].say("B");
    const all = await pi.tool();
    const final = JSON.parse(all.input);
    assert.equal(final.filter((r) => r.state === "completed").length, 7);
    assert.equal(final.find((r) => r.state === "stopped").id, ids[3]);
    await sleep(2200);
    assert.equal(pi.queue.length, 0, "parent should not be interrupted while busy");
    all.say("Seven completed, one stopped.");
    await sleep(4500);
    assert.equal(pi.queue.length, 0);
    await Promise.all(runs.map(pi.ack));
    pi.tm("parent", "kill-session", "-t", "main");
    await restoreParent(pi, "Seven completed, one stopped.");
    await sleep(4500);
    assert.equal(pi.queue.length, 0);
  });

  test("restart after the answer but before acknowledgement recovers task_status from history", async (t) => {
    const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "support/crash-before-idle.ts")] });
    const { run, response } = await delegate(pi, pi.start, { prompt: "CRASH_WINDOW" });
    (await pi.input("CRASH_WINDOW")).say("Finished.");
    response.call("task_status", { action: "wait-all", ids: [run.id] });
    const status = await pi.tool();
    assert.equal(JSON.parse(status.input)[0].state, "completed");
    status.say("Answer saved before crash.");
    await until("parent crashed", () => {
      try {
        pi.tm("parent", "has-session", "-t", "main");
        return false;
      } catch {
        return true;
      }
    });
    assert.ok(!existsSync(join(pi.dir, "tasks", pi.id, run.id, "acked-done.json")));
    await restoreParent(pi, "Answer saved before crash.");
    await pi.ack(run);
    await sleep(4500);
    assert.equal(pi.queue.length, 0);
  });

  test("a task_status result replaced before the model request still wakes the parent", async (t) => {
    const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "support/replace-status.ts")] });
    const { run, response } = await delegate(pi, pi.start, { prompt: "EDIT_STATUS" });
    const nonce = randomUUID();
    (await pi.input("EDIT_STATUS")).say(nonce);
    response.call("task_status", { action: "wait-all", ids: [run.id] });
    const status = await pi.tool();
    assert.equal(status.input, "Status withheld");
    assert.ok(!JSON.stringify(status.messages).includes(nonce));
    status.say("No result available.");
    const { q, row } = await pi.wake(run, "completed");
    assert.equal(row.text, nonce);
    q.say("Result received.");
    await pi.ack(run);
  });

  test("unseen outcomes wake the parent in one batch and stay acknowledged", async (t) => {
    const pi = await sandbox(t);
    const a = await delegate(pi, pi.start, { prompt: "BATCH_A" });
    const b = await delegate(pi, a.response, { prompt: "BATCH_B" });
    const runs = [a.run, b.run];
    (await pi.input("BATCH_A")).say("A");
    (await pi.input("BATCH_B")).fail();
    await Promise.all(runs.map(pi.result));
    b.response.say("Yielding.");
    const { q, rows } = await pi.wake(a.run, "completed");
    assert.deepEqual(
      rows.map((r) => [r.id, r.state]).sort(),
      [
        [a.run.id, "completed"],
        [b.run.id, "failed"],
      ].sort(),
    );
    await pi.receipt(q, "Received " + rows.length + " outcomes in one turn");
    await Promise.all(runs.map(pi.ack));
    await sleep(4500);
    assert.equal(pi.queue.length, 0);
  });

  test("a task starts once when the previous tmux server exits during launch", async (t) => {
    const bin = mkdtempSync(join(tmpdir(), "exiting-tmux-"));
    t.after(() => rmSync(bin, { recursive: true, force: true }));
    writeFileSync(
      join(bin, "tmux"),
      `#!/bin/sh
real=$(PATH="\${PATH#*:}" command -v tmux)
case " $* " in *' new-session -d -s task-'*)
  if [ ! -e "$HOME/exited" ]; then
    touch "$HOME/exited"
    echo 'server exited unexpectedly' >&2
    exit 1
  fi;;
esac
exec "$real" "$@"
`,
      { mode: 0o700 },
    );
    const pi = await sandbox(t, { env: { PATH: `${bin}:${process.env.PATH}` } });
    const { run, response } = await delegate(pi, pi.start, { prompt: "START_AFTER_EXIT" });
    assert.ok(existsSync(join(pi.dir, "exited")));
    response.say("Yielding.");
    (await pi.input("START_AFTER_EXIT")).say("Started.");
    assert.equal((await pi.result(run)).state, "completed");
    assert.deepEqual(pi.runIds(), [run.id]);
  });

  test("a failed stop preserves the child's own error", async (t) => {
    const bin = mkdtempSync(join(tmpdir(), "failed-stop-"));
    t.after(() => rmSync(bin, { recursive: true, force: true }));
    writeFileSync(
      join(bin, "tmux"),
      `#!/bin/sh
real=$(PATH="\${PATH#*:}" command -v tmux)
case " $* " in *' kill-session -t =task-'*)
  touch "$HOME/stopping"
  while "$real" -L pi-tasks has-session 2>/dev/null; do sleep 0.05; done;;
esac
exec "$real" "$@"
`,
      { mode: 0o700 },
    );
    const pi = await sandbox(t, { env: { PATH: `${bin}:${process.env.PATH}` } });
    const { run, response } = await delegate(pi, pi.start, { prompt: "FAIL_DURING_STOP" });
    const child = await pi.input("FAIL_DURING_STOP");
    response.call("task_status", { action: "stop", ids: [run.id] });
    await until("stop requested", () => existsSync(join(pi.dir, "stopping")));
    child.fail();
    (await pi.tool()).say("Checking the child result.");
    const result = await pi.result(run);
    assert.equal(result.state, "failed");
    assert.match(result.text, /fixture refused request/);
  });

  test("wait-any and stop acknowledge only the returned terminal rows", async (t) => {
    // Let the child handle SIGHUP before the parent receives tmux's confirmation.
    const bin = mkdtempSync(join(tmpdir(), "slow-tmux-"));
    t.after(() => rmSync(bin, { recursive: true, force: true }));
    writeFileSync(
      join(bin, "tmux"),
      `#!/bin/sh
real=$(PATH="\${PATH#*:}" command -v tmux)
"$real" "$@" || exit $?
case " $* " in *' kill-session -t =task-'*) sleep 0.4;; esac
`,
      { mode: 0o700 },
    );
    const pi = await sandbox(t, { env: { PATH: `${bin}:${process.env.PATH}` } });
    const a = await delegate(pi, pi.start, { prompt: "EARLY_FAILURE" });
    const b = await delegate(pi, a.response, { prompt: "STOP_ME" });
    const c = await delegate(pi, b.response, { prompt: "LATE_RESULT" });
    const late = await pi.input("LATE_RESULT");
    await pi.input("STOP_ME");
    (await pi.input("EARLY_FAILURE")).fail();
    c.response.call("task_status", { action: "wait-any", ids: [a.run.id, c.run.id] });
    const any = await pi.tool();
    assert.deepEqual(
      JSON.parse(any.input).map((r) => r.state),
      ["failed", "running"],
    );
    any.call("task_status", { action: "stop", ids: [b.run.id] });
    const stopped = await pi.tool();
    assert.equal(JSON.parse(stopped.input).state, "stopped");
    late.say("Finished later.");
    await pi.result(c.run);
    stopped.say("One failed, one stopped.");
    const { q, rows } = await pi.wake(c.run, "completed");
    assert.equal(rows.length, 1);
    await pi.receipt(q, "Received the last result.");
    await Promise.all([a.run, b.run, c.run].map(pi.ack));
  });

  test("reject invalid model, resume id, and stop-all without starting any process", async (t) => {
    const pi = await sandbox(t);
    let request = pi.start;
    for (const [tool, params, expected] of [
      ["task", { prompt: "BAD_MODEL", model: "fixture/not-installed" }, /Unknown model/],
      ["task", { prompt: "BAD_RESUME", resume: "missing" }, /Resume requires/],
      ["task_status", { action: "stop" }, /Select one active run/],
      ["task_status", { action: "list", ids: ["missing"] }, /Unknown run ID/],
    ]) {
      request.call(tool, params);
      request = await pi.tool();
      assert.match(request.input, expected);
    }
    request.call("task_status", {});
    const list = await pi.tool();
    assert.deepEqual(JSON.parse(list.input), []);
    list.say("Checked invalid operations.");
  });

  test("bundled pi-intercom routes steering to the live childId from task_status", async (t) => {
    const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "../../extensions/intercom/index.ts")] });
    const { run, response } = await delegate(pi, pi.start, { prompt: "CHANGE_PLAN" });
    const child = await pi.input("CHANGE_PLAN");
    response.call("task_status", { ids: [run.id] });
    const status = await pi.tool();
    const [{ childId }] = JSON.parse(status.input);
    assert.ok(childId && childId !== pi.id);
    // The child can reach the model before its Intercom connection is registered.
    let turn = status;
    await until(`Intercom registration for ${childId}`, async () => {
      turn.call("intercom", { action: "list" });
      turn = await pi.tool();
      return turn.input.includes(`(${childId.slice(0, 8)}`);
    });
    const nonce = "STEER_" + randomUUID();
    turn.call("intercom", { action: "send", to: childId, message: "Too late", delivery: "follow-up" });
    const rejected = await pi.tool();
    assert.match(rejected.input, /follow-up requires/i);
    rejected.call("intercom", { action: "send", to: childId, message: nonce });
    const delivery = await pi.tool();
    assert.match(delivery.input, /^Message sent to /);
    delivery.say("Yielding.");
    child.say("Original answer");
    const steered = await pi.input(nonce);
    assert.ok(JSON.stringify(steered.messages).includes("CHANGE_PLAN"));
    steered.say("Revised: " + nonce);
    const { q, row } = await pi.wake(run, "completed");
    assert.equal(row.text, "Revised: " + nonce);
    await pi.receipt(q, row.text);
  });

  test("a native decision interrupts wait-all and reaches only the asking child without Intercom", async (t) => {
    const pi = await sandbox(t);
    const { run, response } = await delegate(pi, pi.start, { prompt: "CHECK_SCOPE" });
    const child = await pi.input("CHECK_SCOPE");
    response.call("task_status", { action: "wait-all", ids: [run.id] });
    await sleep(500);
    child.call("contact_supervisor", { reason: "need_decision", message: "Include fixtures?" });
    const question = await pi.input("Include fixtures?");
    const [{ contact }] = JSON.parse(question.input);
    const params = { action: "reply", requestId: contact.id, answer: "Skip fixtures" };
    question.call("task_status", params);
    const reply = await pi.input("Skip fixtures");
    assert.equal(reply.input, "Skip fixtures");
    reply.say("Checked source only.");
    (await pi.tool()).call("task_status", params);
    const duplicate = await pi.tool();
    assert.match(duplicate.input, /live requestId|already closed/);
    duplicate.say("Decision sent.");
    const { q, row } = await pi.wake(run, "completed");
    assert.equal(row.text, "Checked source only.");
    q.say("Done.");
  });

  test("progress is nonblocking and an idle parent can correct a rejected interview answer", async (t) => {
    const pi = await sandbox(t, { extensions: [resolve(import.meta.dirname, "../../extensions/intercom/index.ts")] });
    const { run, response } = await delegate(pi, pi.start, { prompt: "CHECK_API" });
    response.say("Yielding.");
    (await pi.input("CHECK_API")).call("contact_supervisor", {
      reason: "progress_update",
      message: "Two versions found",
    });
    const child = await pi.tool();
    const progress = await pi.wake(run, "running");
    assert.equal(progress.row.contact.message, "Two versions found");
    progress.q.say("Noted.");
    child.call("contact_supervisor", {
      reason: "interview_request",
      interview: {
        questions: [
          { id: "api", type: "single", question: "Version?", options: ["v1", "v2"] },
          { id: "tests", type: "multi", question: "Which suites?", options: ["unit", "integration"] },
        ],
      },
    });
    const { q, row } = await pi.wake(run, "running");
    assert.equal(row.attention, "needs decision");
    const params = {
      action: "reply",
      requestId: row.contact.id,
      answer: {
        responses: [
          { id: "api", value: "v3" },
          { id: "tests", value: ["unit"] },
        ],
      },
    };
    q.call("task_status", params);
    const invalid = await pi.tool();
    assert.match(invalid.input, /Invalid answer for api/);
    params.answer.responses[0].value = "v2";
    invalid.call("task_status", params);
    const answer = await pi.input('"responses"');
    assert.deepEqual(JSON.parse(answer.input), params.answer);
    (await pi.tool()).say("Sent.");
    answer.say("Reviewed v2.");
    (await pi.wake(run, "completed")).q.say("Done.");
  });

  test("a failed parent model turn must not silently consume the completion", async (t) => {
    const pi = await sandbox(t);
    const { run, response } = await delegate(pi, pi.start, { prompt: "RETRY_WAKE" });
    response.say("Yielding.");
    (await pi.input("RETRY_WAKE")).say("Work saved.");
    const first = await pi.wake(run, "completed");
    first.q.fail();
    const retry = await pi.wake(run, "completed", 14_000);
    assert.equal(first.row.text, retry.row.text);
    await pi.receipt(retry.q, "Recovered after failed parent turn");
    await pi.ack(run);
    assert.deepEqual(pi.runIds(), [run.id]);
  });

  test("persistent parent provider errors cannot create an automatic retry loop", async (t) => {
    const pi = await sandbox(t);
    const { run, response } = await delegate(pi, pi.start, { prompt: "TWO_ERRORS" });
    response.say("Yielding.");
    (await pi.input("TWO_ERRORS")).say("Only run this once.");
    (await pi.wake(run, "completed")).q.fail();
    (await pi.wake(run, "completed")).q.fail();
    await sleep(5200);
    assert.equal(pi.queue.length, 0);
    assert.deepEqual(pi.runIds(), [run.id]);
    assert.match(pi.tm("parent", "capture-pane", "-p", "-t", "main"), /Task update still pending/);
  });
});
