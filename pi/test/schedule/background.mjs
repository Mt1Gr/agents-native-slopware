import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { fauxProvider, fauxToolCall, fauxAssistantMessage as reply } from "@earendil-works/pi-ai/providers/faux";
import { writeCapabilities } from "../../automation/capabilities.mjs";
import { client } from "../../automation/protocol.mjs";
import { serve } from "../../automation/service.mjs";
import { events } from "../../extensions/background/background.ts";
import { openRunner } from "../../extensions/background/runner.mjs";
import { sandbox, until } from "../subagents/support/pi.mjs";

const question = reply(fauxToolCall("ask_supervisor", { question: "Include generated files?" }), {
  stopReason: "toolUse",
});
async function fixture(t, responses, schedule = true) {
  const dir = await mkdtemp(join(tmpdir(), "pi-bg-"));
  writeCapabilities(dir, { schedule, background: true });
  const path = join(dir, "pi-schedule", "scheduler.sock");
  await mkdir(join(dir, "pi-schedule"));
  const models = createModels();
  const faux = fauxProvider({ models: [{ id: "one" }, { id: "two" }] });
  faux.setResponses(responses);
  models.setProvider(faux.provider);
  models.settleCredentialWrites = async () => {};
  let now = Date.now();
  const start = () =>
    serve(dir, path, () => now, {
      openRunner,
      subscriptionModels: async () => models,
      choices: async () => models.getModels().map((m) => ({ provider: m.provider, model: m.id })),
    });
  let service = await start();
  t.after(async () => {
    await service.close();
    await rm(dir, { recursive: true, force: true });
  });
  async function peer(session) {
    const socket = client(
      path,
      () => {},
      () => {},
    );
    const token = await socket.request("hello", {
      session,
      tree: dir,
      cwd: dir,
      file: join(dir, session),
      profile: dir,
    });
    const request = (op, data) => socket.request(op, { token, ...data });
    const agent = (action, j, data) =>
      request("background", { api: 2, action, agent: j?.id, revision: j?.revision, ...data });
    return Object.assign(agent, { request });
  }
  const plan = {
    name: "Review",
    prompt: "Read the parser",
    provider: "faux",
    model: "one",
    minutes: 1,
    maxTurns: 5,
    profile: dir,
    commands: [],
    base: null,
    zone: "UTC",
    at: 0,
    exact: false,
  };
  async function interactive(names = ["schedule", "background"]) {
    const pi = await sandbox(t, {
      subagents: false,
      env: { XDG_RUNTIME_DIR: dir },
      extensions: names.map((name) => resolve(import.meta.dirname, `../../extensions/${name}/index.ts`)),
    });
    const tm = (...keys) => pi.tm("parent", ...keys);
    tm("resize-window", "-x", "110", "-y", "36");
    return {
      ...pi,
      send: (...keys) => tm("send-keys", ...keys),
      see: (text) => until(text, () => tm("capture-pane", "-p").includes(text)),
    };
  }
  return {
    plan,
    peer,
    interactive,
    faux,
    models,
    now,
    advance(at) {
      now = at;
    },
    wake(at) {
      now = at;
      service.resume();
    },
    async restart(beforeOpen) {
      await service.close();
      beforeOpen?.(dir);
      service = await start();
    },
  };
}

async function pendingQuestion(t) {
  const f = await fixture(t, [question, reply("Reviewed")]);
  const observer = await f.peer("observer");
  const pi = await f.interactive();
  pi.start.call("background_agent", { action: "start", prompt: "Review parser", model: "faux/one" });
  await pi.see("Start background agent");
  pi.send("Down", "Enter");
  const started = await pi.tool();
  const job = JSON.parse(started.input);
  started.say("Started");
  const wake = await pi.input("Include generated files?");
  return { pi, wake, get: () => observer("get", job) };
}

test("automatic supervision cannot write in the foreground project even with a forged tool call", async (t) => {
  const { pi, wake, get } = await pendingQuestion(t);
  wake.toolDelta(
    [
      {
        index: 0,
        id: "unexpected",
        type: "function",
        function: { name: "write", arguments: JSON.stringify({ path: "unapproved.txt", content: "unexpected" }) },
      },
    ],
    true,
  );
  await until("event handled", async () => !(await get()).uncertain || pi.queue.length);
  if (wake.names.includes("write")) await pi.tool();
  await assert.rejects(access(join(pi.dir, "unapproved.txt")), { code: "ENOENT" });
  assert.deepEqual(wake.names, ["answer"]);
  assert.equal((await get()).status, "waiting");
  pi.send("Ordinary user request", "Enter");
  const ordinary = await pi.input("Ordinary user request");
  assert.doesNotMatch(JSON.stringify(ordinary.messages), /Include generated files/);
  await pi.receipt(ordinary, "manual tools still work");
});

test("a later foreground turn cannot use delivered event metadata to bypass confirmation", async (t) => {
  const { pi, wake, get } = await pendingQuestion(t);
  wake.say("Need a decision");
  await until("notification received", async () => !(await get()).uncertain);
  const { id, event, revision } = await get();
  pi.send("Discuss excluding generated files", "Enter");
  const turn = await pi.input("Discuss excluding generated files");
  turn.call("background_agent", { action: "feedback", agent: id, event, revision, prompt: "Exclude generated files" });
  await until(
    "confirmation or tool result",
    () => pi.tm("parent", "capture-pane", "-p").includes("Send feedback") || pi.queue.length,
  );
  assert.equal((await get()).status, "waiting");
  await pi.see("Send feedback");
  pi.send("Down", "Enter");
  (await pi.tool()).say("Answered");
  await until("confirmed answer", async () => (await get()).result === "Reviewed");
});

test("closed supervision events cannot authorize an answer at the service", async (t) => {
  const f = await fixture(t, [question, reply("Unexpected")]);
  const a = await f.peer("a");
  const job = await a("start", null, { key: "expired", plan: f.plan });
  await until("question", async () => (await a("get", job)).question);
  const delivered = await a("delivered", await a("get", job));
  await a("received", delivered);
  const current = await a("get", job);
  await assert.rejects(
    a("answer", current, { automatic: true, event: current.event, question: current.question.id, value: "Yes" }),
    /Stale/,
  );
  assert.equal((await a("get", job)).status, "waiting");
});

test("background details reflow while open and keep the full task reachable", async (t) => {
  const f = await fixture(t, []);
  const a = await f.peer("observer");
  const prompt = "First check\n" + "Review branch\n".repeat(22) + "Last check";
  await a("schedule", null, { key: "review", plan: { ...f.plan, prompt, at: Math.ceil(f.now / 60000 + 5) * 60000 } });
  const pi = await f.interactive();
  const resize = (w, h) => pi.tm("parent", "resize-window", "-x", w, "-y", h);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.say("Ready");
  await pi.see("Ready");
  resize("80", "24");
  pi.send("/background", "Enter");
  await pi.see("Project + mine");
  pi.send("Tab");
  await pi.see("First check");
  pi.send("Enter");
  await pi.see("Supervisor:");
  assert.ok(!pane().includes("First check") || !pane().includes("Last check"));
  resize("174", "48");
  await until("whole task", () => /First check[\s\S]*Last check/.test(pane()));
  assert.match(pane(), /╰─{128}╯/);
  resize("80", "24");
  await pi.see("╰" + "─".repeat(78) + "╯");
  pi.send("PageUp");
  await pi.see("First check");
  pi.send("PageDown");
  await pi.see("Last check");
});

test("Background alone runs immediate work and refuses a delayed start", async (t) => {
  const f = await fixture(t, [reply("Parser checked")], false);
  const a = await f.peer("observer");
  await assert.rejects(a("schedule", null, { key: "later", plan: f.plan }), /schedules setup/);
  const pi = await f.interactive(["background"]);
  pi.start.call("background_agent", { action: "start", prompt: "Check parser", model: "faux/one" });
  await pi.see("Start background agent");
  pi.send("Down", "Enter");
  const result = await pi.tool();
  const job = JSON.parse(result.input);
  result.say("Started");
  await pi.see("Parser checked");
  assert.equal(pi.queue.length, 0);
  assert.equal((await a("get", job)).result, "Parser checked");
});

test("cancelling at the deadline before the timer fires never admits the job", async (t) => {
  const f = await fixture(t, [reply("Unexpected launch")]);
  const a = await f.peer("a");
  const at = Math.ceil(f.now / 60000) * 60000 + 60000;
  const j = await a("schedule", null, { key: "cancel", plan: { ...f.plan, at } });
  await a.request("list");
  f.advance(at);
  await a("stop", j);
  f.wake(at);
  assert.equal((await a.request("list")).jobs[0].status, "cancelled");
  assert.equal(f.faux.state.callCount, 0);
});

test("a held start can be cancelled while Schedule is disabled", async (t) => {
  const f = await fixture(t, []);
  const a = await f.peer("a");
  const at = Math.ceil(f.now / 60000) * 60000 + 60000;
  const j = await a("schedule", null, { key: "held", plan: { ...f.plan, at } });
  await a.request("uninstall", { capability: "schedule" });
  const held = await a("get", j);
  assert.equal(held.status, "held");
  assert.match(held.result, /Schedule/);
  await a("stop", held);
  await f.restart();
  const b = await f.peer("a");
  await b.request("enable", { capability: "schedule" });
  f.wake(at);
  assert.equal((await b.request("list")).jobs[0].status, "cancelled");
  assert.equal((await b("get", j)).status, "stopped");
  assert.equal(f.faux.state.callCount, 0);
});

test("time edits and takeover preserve approval, cancellation cannot stop an admitted run", async (t) => {
  const f = await fixture(t, [question]);
  const a = await f.peer("a"),
    b = await f.peer("b");
  const at = Math.ceil(f.now / 60000) * 60000 + 60000;
  const plan = { ...f.plan, at };
  const cancelled = await a("schedule", null, { key: "cancelled", plan });
  await a("stop", cancelled);
  const initial = await a("schedule", null, { key: "once", plan });
  const taken = await b("take", initial);
  const edited = await b("edit", taken, { plan: { ...plan, at: at + 60000 } });
  assert.equal(edited.approval, initial.approval);
  const approved = await b("model", edited, { provider: "faux", model: "two" });
  assert.notEqual(approved.approval, initial.approval);
  f.wake(at);
  assert.equal((await b("get", initial)).status, "scheduled");
  f.wake(at + 60000);
  await until("agent waiting", async () => (await b("get", initial)).question);
  await assert.rejects(b("stop", approved), /changed/);
  assert.deepEqual(
    (await b.request("list")).jobs.map((j) => j.status),
    ["cancelled", "dispatched"],
  );
  assert.equal(f.faux.state.callCount, 1);
  assert.deepEqual(await b.request("uninstall", { capability: "schedule" }), { last: false });
  await assert.rejects(b.request("uninstall", { capability: "background" }), /Stop active/);
  assert.equal((await b("get", initial)).status, "waiting");
});

test("removing Background preserves reminders and holds triggers across reinstall", async (t) => {
  const f = await fixture(t, [reply("Reviewed")]);
  const a = await f.peer("a");
  const at = Math.ceil(f.now / 60000) * 60000 + 60000;
  await a.request("create", {
    key: "reminder",
    at,
    zone: "UTC",
    prompt: "Continue",
    exact: false,
    auto: false,
    shipping: false,
    dependsOnCodeChanges: false,
  });
  const j = await a("schedule", null, { key: "later", plan: { ...f.plan, at } });
  await a.request("uninstall", { capability: "background" });
  f.wake(at);
  await until("reminder still due", async () => (await a.request("list", { focus: true })).jobs[0]?.status === "due");
  await a.request("enable", { capability: "background" });
  const held = await a("get", j);
  assert.equal(held.status, "review");
  assert.equal(f.faux.state.callCount, 0);
  await a("review", held);
  await until("reviewed", async () => (await a("get", j)).result === "Reviewed");
});

test("legacy timers migrate once and remain held after restart", async (t) => {
  const f = await fixture(t, []);
  await f.restart((dir) => {
    const db = new DatabaseSync(join(dir, "background.sqlite"));
    db.prepare("INSERT INTO agents VALUES (?,?)").run(
      "legacy",
      JSON.stringify({
        ...f.plan,
        id: "legacy",
        tree: dir,
        status: "scheduled",
        delayed: true,
        at: 60000,
        revision: 1,
        order: 0,
        history: [],
        effects: [],
        next: [],
      }),
    );
    db.close();
  });
  await f.restart();
  const a = await f.peer("a");
  assert.deepEqual(
    (await a.request("list")).jobs.map((j) => j.status),
    ["review"],
  );
  assert.match((await a("get", { id: "legacy" })).result, /Imported/);
  assert.equal(f.faux.state.callCount, 0);
});

test("schedule in Pi A, close it, recover a question and supervise from Pi B in another project", async (t) => {
  const f = await fixture(t, [
    question,
    (ctx) => {
      assert.equal(ctx.messages.at(-1).content[0].text, "Exclude generated files");
      return reply("Reviewed parser");
    },
  ]);
  const a = await f.interactive();
  a.start.call("schedule", {
    prompt: "Inspect the parser. Exclude generated files.",
    when: "in 2 minutes",
    background: { name: "Parser audit", model: "faux/one" },
  });
  await a.see("Schedule background agent");
  a.send("Down", "Enter");
  const result = await a.tool();
  const job = JSON.parse(result.input);
  assert.equal(job.status, "scheduled");
  result.say("Scheduled");
  await a.see("Scheduled");
  a.tm("parent", "kill-server");
  f.wake(f.now + 240000);
  const monitor = await f.peer("observer");
  await until("question", async () => (await monitor("get", job)).question);
  await f.restart();
  const b = await f.interactive();
  b.start.call("background_agent", { action: "supervise", agent: job.id });
  await b.see("Supervise here");
  b.send("Down", "Enter");
  (await b.tool()).say("Supervising");
  const wake = await b.input("Include generated files?");
  assert.deepEqual(JSON.parse(wake.input), {
    goal: "Inspect the parser. Exclude generated files.",
    question: "Include generated files?",
  });
  assert.deepEqual(wake.names, ["answer"]);
  wake.call("answer", { text: "Exclude generated files" });
  await b.see("Automatic answer");
  await b.see("Reviewed parser");
  assert.equal(b.queue.length, 0);
  b.send("/background", "Enter");
  await b.see("Project + mine");
  b.send("Enter");
  await b.see("Reviewed parser");
  assert.equal(f.faux.state.callCount, 2);
});

test("an editor becoming busy releases unsent events for the next idle check", async (t) => {
  const f = await fixture(t, [question]);
  const a = await f.peer("a");
  const j = await a("start", null, { key: "notice", plan: f.plan });
  await until("question", async () => (await a("get", j)).question);
  const messages = [];
  const check = (ready) =>
    events(
      { sendMessage: (msg) => messages.push(msg) },
      { ui: { setStatus() {} } },
      { agent: (action, data) => a(action, null, data) },
      ready,
    );
  let calls = 0;
  await check(() => ++calls === 1);
  assert.equal(messages.length, 0);
  await check(() => true);
  await check(() => true);
  assert.equal(messages.length, 1);
  assert.match(messages[0].content, /Include generated files/);
});

test("a recovered answer survives lost sign-in and resumes the same conversation", async (t) => {
  const f = await fixture(t, [question, (ctx) => reply(ctx.messages.at(-1).content[0].text)]);
  const a = await f.peer("a");
  const j = await a("start", null, { key: "auth", plan: f.plan });
  await until("question", async () => (await a("get", j)).question);
  await f.restart();
  const b = await f.peer("a");
  const waiting = await b("get", j);
  const available = t.mock.method(f.models, "getAvailable", async () => []);
  await b("answer", waiting, { question: waiting.question.id, value: "Exclude generated files" });
  await until("preflight ended", async () => (await b("get", j)).result);
  const paused = await b("get", j);
  assert.equal(paused.status, "paused");
  assert.equal(paused.rounds, 1);
  await assert.rejects(b.request("uninstall", { capability: "background" }), /Stop active/);
  available.mock.restore();
  await f.restart();
  const c = await f.peer("a");
  await c("retry", paused);
  await until("resumed", async () => (await c("get", j)).result === "Exclude generated files");
  assert.equal((await c("get", j)).run, waiting.run);
  assert.equal(f.faux.state.callCount, 2);
});

test("queued command decisions require inspection on restart, never a text reply", async (t) => {
  const command = "echo ran > receipt";
  const ask = reply(fauxToolCall("bash", { command }), { stopReason: "toolUse" });
  const block = (_, { signal }) =>
    new Promise((resolve) => signal.addEventListener("abort", () => resolve(reply("Closed"))));
  const f = await fixture(t, [ask, ask, block, block, reply("Done"), reply("Done")]);
  const git = (...args) => execFileSync("git", args, { cwd: f.plan.profile, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-m", "fixture");
  const plan = { ...f.plan, base: git("rev-parse", "HEAD") };
  const a = await f.peer("a");
  const jobs = [];
  for (const key of ["allow", "deny"]) {
    const j = await a("start", null, { key, plan });
    await until("permission", async () => (await a("get", j)).question?.command);
    jobs.push(await a("get", j));
  }
  for (const key of ["first", "second"]) await a("start", null, { key, plan: f.plan });
  await until("both running", () => f.faux.state.callCount === 4);
  for (const j of jobs) {
    const row = await a("answer", j, { question: j.question.id, value: j.key === "allow" });
    assert.equal(row.status, "queued");
  }
  await f.restart();
  const b = await f.peer("a");
  for (const j of jobs) {
    const row = await b("get", j);
    assert.equal(row.status, "review");
    assert.ok(row.result.includes(command));
    await assert.rejects(access(join(row.cwd, "receipt")), { code: "ENOENT" });
  }
});

test("a transient provider retry consumes no tool rounds", async (t) => {
  const f = await fixture(t, [reply("", { stopReason: "error", errorMessage: "503 overloaded" }), reply("Done")]);
  const a = await f.peer("a");
  const j = await a("start", null, { key: "retry", plan: { ...f.plan, maxTurns: 1 } });
  await until("answer", async () => (await a("get", j)).result);
  const row = await a("get", j);
  assert.equal(row.result, "Done");
  assert.equal(row.rounds, 0);
  assert.equal(f.faux.state.callCount, 2);
});

test("takeover rejects stale answers, switches model and deduplicates launches", async (t) => {
  const f = await fixture(t, [question, (_ctx, _, _state, model) => reply(model.id)]);
  const a = await f.peer("a"),
    b = await f.peer("b");
  const data = { plan: f.plan, key: "launch" };
  const j = await a("start", null, data);
  assert.equal((await a("start", null, data)).id, j.id);
  await until("wait", async () => (await a("get", j)).question);
  const stale = await a("delivered", await a("get", j));
  const take = await b("take", stale);
  const answer = { value: "No", question: stale.question.id, automatic: true, event: stale.event };
  await assert.rejects(a("answer", stale, answer), /changed/);
  await assert.rejects(a("answer", take, answer), /Stale/);
  const switched = await b("model", take, { provider: "faux", model: "two" });
  const delivered = await b("delivered", switched);
  await b("answer", delivered, answer);
  await assert.rejects(b("answer", delivered, answer), /changed/);
  await until("finished", async () => (await b("get", j)).status === "finished");
  assert.equal((await b("get", j)).result, "two");
});

test("a model change during a request only affects the next generation", async (t) => {
  const gate = Promise.withResolvers();
  const f = await fixture(t, [
    async (_, __, _state, model) => {
      assert.equal(model.id, "one");
      await gate.promise;
      return reply(fauxToolCall("search", { query: "unused" }), { stopReason: "toolUse" });
    },
    (_, __, _state, model) => reply(model.id),
  ]);
  const a = await f.peer("a");
  const j = await a("start", null, { plan: f.plan, key: "switch" });
  await until("generation", () => f.faux.state.callCount === 1);
  const switched = await a("model", j, { provider: "faux", model: "two" });
  gate.resolve();
  assert.equal(switched.pendingModel, "two");
  await until("finished", async () => (await a("get", j)).status === "finished");
  assert.equal((await a("get", j)).result, "two");
});

test("an older queued assignment gets the next slot before an exact start", async (t) => {
  const first = Promise.withResolvers(),
    rest = Promise.withResolvers();
  const f = await fixture(t, [() => first.promise, () => rest.promise, () => rest.promise, reply("Exact")]);
  const a = await f.peer("a");
  const plan = { ...f.plan, minutes: 5 };
  for (const key of ["first", "second"]) await a("start", null, { key, plan });
  await until("both running", () => f.faux.state.callCount === 2);
  const at = Math.ceil(f.now / 60000) * 60000 + 60000;
  const exact = await a("schedule", null, { key: "exact", plan: { ...plan, at, exact: true } });
  const older = await a("schedule", null, { key: "older", plan: { ...plan, at: at - 60000 } });
  f.wake(at);
  assert.equal((await a("get", older)).status, "queued");
  first.resolve(reply("Ready"));
  await until("older running", async () => (await a("get", older)).status === "running");
  assert.equal((await a("get", exact)).status, "scheduled");
  await until("older generating", () => f.faux.state.callCount === 3);
  rest.resolve(reply("Done"));
  await until("exact claimed remaining slot", async () => (await a("get", exact)).result === "Exact");
});

test("two slots, missed minute, blocked time, stop and continuation after restart", async (t) => {
  const gate = Promise.withResolvers();
  const f = await fixture(t, [() => gate.promise, () => gate.promise, question, reply("Continued")]);
  const a = await f.peer("a");
  const start = (key, options) =>
    a(options?.at ? "schedule" : "start", null, { key, plan: { ...f.plan, minutes: 5, ...options } });
  const first = await start("first"),
    second = await start("second");
  const at = Math.ceil(f.now / 60000) * 60000 + 60000;
  const exact = await start("exact", { exact: true, at });
  const queued = await start("queued");
  assert.equal(queued.status, "queued");
  f.wake(at + 60000);
  assert.equal((await a("get", exact)).status, "review");
  await until("both slots claimed", () => f.faux.state.callCount === 2);
  gate.resolve(reply("Ready"));
  await until("question", async () => (await a("get", queued)).question);
  for (const j of [first, second]) await until("finished", async () => (await a("get", j)).status === "finished");
  f.wake(at + 900000);
  assert.equal((await a("get", queued)).usedMs, 0);
  await f.restart();
  const b = await f.peer("b");
  const stopped = await b("stop", await b("get", queued));
  await b("follow", stopped, { value: "Continue" });
  await until("continued", async () => (await b("get", queued)).result === "Continued");
});
