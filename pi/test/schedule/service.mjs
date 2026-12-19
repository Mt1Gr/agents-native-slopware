import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { serve } from "../../automation/service.mjs";
import { client, receive, send, version } from "../../automation/protocol.mjs";
import { when } from "../../extensions/schedule/time.mjs";
import { sandbox, until } from "../subagents/support/pi.mjs";

const minute = 60000;
const at = Math.ceil(Date.now() / minute) * minute + minute;
const plan = { prompt: "Continue reviewing the changes", at, exact: false, zone: "Europe/Warsaw",
  auto: true, shipping: false, dependsOnCodeChanges: true };

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi-time-"));
  const runtime = join(dir, "pi-schedule");
  await mkdir(runtime);
  const path = join(runtime, "scheduler.sock");
  let now = at - minute;
  const start = () => serve(dir, path, () => now);
  let service = await start();
  t.after(async () => { await service.close(); await rm(dir, { recursive: true, force: true }); });
  async function peer(session, tree = "/repo") {
    const socket = client(path, () => {}, () => {});
    const token = await socket.request("hello", { session, tree, file: `/${session}.jsonl`, cwd: tree });
    const request = (op, data) => socket.request(op, { token, ...data });
    async function job(key, status) {
      for (let i = 0; i < 100; i++) {
        const row = (await request("list")).jobs.find(j => j.key === key);
        if (row && (!status || row.status === status)) return row;
        await sleep(15);
      }
      assert.fail(`Missing ${key} in ${status}: ${JSON.stringify(await request("list"))}`);
    }
    async function create(key, options) {
      await request("create", { ...plan, ...options, key });
      await request("anchor", { key, revision: 1, anchor: "initial" });
    }
    const run = async (key, data) => request("run", { key, revision: (await job(key)).revision, anchor: "initial", ...data });
    return { request, create, run, job, close: socket.close };
  }
  return { peer, dir, path, start,
    wake(time) { now = time; service.resume(); },
    async restart(time) { await service.close(); now = time; service = await start(); },
  };
}

function anchoredJob(monitor) {
  return until("persisted approval anchor", async () => {
    const [job] = (await monitor.request("list")).jobs;
    return job?.anchor && job;
  });
}

test("Warsaw gaps, overlaps, offsets and day boundaries", () => {
  const parse = s => new Date(when(s, "Europe/Warsaw", Date.parse("2026-03-27T23:30Z"))).toISOString();
  assert.equal(parse("tomorrow 09:00"), "2026-03-29T07:00:00.000Z");
  assert.throws(() => parse("2026-03-29 02:30"), /ambiguous/);
  assert.throws(() => parse("2026-10-25 02:30"), /ambiguous/);
  assert.equal(parse("2026-10-25 02:30+02:00"), "2026-10-25T00:30:00.000Z");
  assert.equal(parse("2026-10-25 02:30+01:00"), "2026-10-25T01:30:00.000Z");
  assert.throws(() => parse("00:01"), /future/);
});

test("one storage writer, partial frames, invalid versions and duplicate session rejection", async t => {
  const f = await fixture(t);
  await assert.rejects(f.start(), /lock/);
  const raw = connect(f.path);
  raw.write('{"version":');
  await sleep(10);
  raw.write(`${version},"id":4,"op":"list"}\n{"version":${version},"id":5,"op":"list"}\n`);
  let data = "";
  raw.on("data", chunk => { data += chunk; });
  await until("both frames", () => data.split("\n").length === 3);
  assert.deepEqual(data.trim().split("\n").map(line => JSON.parse(line).id), [4, 5]);
  raw.write('{"version":-1}\n');
  await once(raw, "close");
  const a = await f.peer("A");
  const duplicate = await f.peer("A");
  assert.equal((await a.request("list")).unique, false);
  await assert.rejects(a.create("x"), /duplicate/);
  duplicate.close();
});

for (const seconds of [-1, 0, 59, 60]) {
  test(`strict minute at ${seconds}s`, async t => {
    const f = await fixture(t);
    const a = await f.peer("A");
    await a.create("x", { exact: true });
    f.wake(at + seconds * 1000);
    if (seconds < 0) return assert.rejects(a.run("x"), /Not due/);
    await a.job("x", "due");
    if (seconds === 60) await assert.rejects(a.run("x"), /Approval required/);
    else assert.ok((await a.run("x")).attempt);
  });
}

test("recovery, request deduplication, stale grants, later turns and cross-session cancellation", async t => {
  const f = await fixture(t);
  const a = await f.peer("A");
  await a.create("first");
  await a.create("second");
  await a.create("third");
  await f.restart(at + 86400000);
  const reopened = await f.peer("A"), b = await f.peer("B");
  await reopened.job("first", "due");
  assert.equal(await reopened.request("create", { ...plan, key: "first" }), "first");
  await assert.rejects(reopened.request("create", { ...plan, key: "first", prompt: "different" }), /reused/);
  await assert.rejects(reopened.run("first", { anchor: "later" }), /Approval/);
  await assert.rejects(b.run("first", { confirmed: true }), /original/);
  const third = await b.job("third", "due");
  await b.request("cancel", third);
  await assert.rejects(reopened.request("run", third), /changed/);
  const grant = await reopened.run("first");
  assert.ok(grant.attempt);
  await assert.rejects(b.request("cancel", await b.job("first")), /Too late/);
  await reopened.job("second", "waiting");
  await assert.rejects(reopened.run("second"), /Approval/);
  await reopened.request("finish", { ...grant, key: "first", ok: true });
  await reopened.job("first", "finished");
  assert.deepEqual((await reopened.request("list", { focus: true })).jobs.map(j => j.key), ["second"]);
  assert.deepEqual((await b.request("list", { focus: true })).jobs, []);
  assert.ok((await reopened.run("second", { confirmed: true })).attempt);
});

test("only declared dependencies in the same worktree conflict", async t => {
  const f = await fixture(t);
  const [edit, tests, ci, other] = await Promise.all([f.peer("A"), f.peer("B"), f.peer("C"), f.peer("D", "/fork")]);
  await edit.create("edit");
  await tests.create("test");
  await ci.create("ci", { dependsOnCodeChanges: false });
  await other.create("other");
  f.wake(at);
  await edit.job("edit", "due");
  assert.ok((await edit.run("edit")).attempt);
  assert.ok((await tests.run("test", { confirmed: true })).blocked);
  await ci.job("ci", "due");
  await other.job("other", "due");
  assert.ok((await ci.run("ci")).attempt);
  assert.ok((await other.run("other")).attempt);
});

test("postponement survives restart, uninstall revokes approval and cancelled timers stay cancelled", async t => {
  const f = await fixture(t);
  const a = await f.peer("A");
  await a.create("later");
  await a.create("cancel");
  await a.request("cancel", await a.job("cancel"));
  await a.request("postpone", { key: "later", revision: 2, at: at + minute, anchor: "initial", auto: true });
  await f.restart(at);
  const b = await f.peer("A");
  assert.equal((await b.job("later")).at, at + minute);
  await b.job("cancel", "cancelled");
  await b.request("uninstall", { capability: "schedule" });
  await f.restart(at + minute);
  const c = await f.peer("A");
  await c.job("later", "due");
  await assert.rejects(c.run("later"), /Approval/);
});

test("failed systemctl removal releases the service without restoring approvals", async t => {
  const f = await fixture(t);
  const monitor = await f.peer("observer");
  await monitor.create("pending");
  await mkdir(join(f.dir, "systemd/user"), { recursive: true });
  await writeFile(join(f.dir, "systemd/user/pi-schedule.service"), "# Managed by Pi Schedule\n");
  await writeFile(join(f.dir, "systemctl"), "#!/bin/sh\necho 'disable failed' >&2\nexit 1\n", { mode: 0o755 });
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: f.dir, XDG_CONFIG_HOME: f.dir, PATH: `${f.dir}:${process.env.PATH}` } });
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.say("Ready");
  await until("idle", () => pane().includes("Ready"));
  send("/schedules uninstall", "Enter");
  await until("confirmation", () => pane().includes("Remove service"));
  send("Down", "Enter");
  await until("systemctl failure", () => pane().includes("disable failed"));
  assert.equal((await monitor.job("pending")).auto, false);
  send("/schedules", "Enter");
  await until("reconnected", () => pane().includes("1/1"));
});

test("cancelling while the schedule panel loads does not open a consent overlay", async () => {
  const controller = new AbortController();
  const loading = import("../../automation/choose.ts");
  controller.abort();
  const { choose } = await loading;
  const ui = { custom: () => assert.fail("Opened a cancelled overlay"), select: () => assert.fail("Opened a cancelled selector") };
  assert.equal(await choose({ ui }, "Review project notes\n".repeat(100), ["Run if idle", "Cancel"], controller.signal), undefined);
});

test("the first schedule call waits for the service handshake before asking for consent", async t => {
  let socket, upstream;
  t.after(() => {
    socket?.destroy();
    upstream?.destroy();
  });
  const f = await fixture(t);
  const dir = join(f.dir, "startup");
  await mkdir(join(dir, "pi-schedule"), { recursive: true });
  const proxy = createServer(client => { socket = client; });
  proxy.listen(join(dir, "pi-schedule/scheduler.sock"));
  await once(proxy, "listening");
  t.after(() => proxy.close());
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: dir } });
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.call("schedule", { prompt: "Cancel me", when: "in 1 minute" });
  await until("first call", () => socket && pane().includes("Cancel me"));
  pi.tm("parent", "send-keys", "Escape");
  await until("cancel before hello", () => !pane().includes("Working"), 3000);
  pi.tm("parent", "send-keys", "Try again", "Enter");
  (await pi.input("Try again", 3000)).call("schedule", { prompt: "Review notes", when: "in 1 minute" });
  await until("retry", () => pane().includes("Review notes"));
  assert.doesNotMatch(pane(), /Run if idle/);

  // Only now let the real service receive hello and return its token.
  upstream = connect(f.path);
  socket.pipe(upstream).pipe(socket);
  await until("consent or error", () => pane().includes("Run if idle") || pi.queue.length);
  assert.match(pane(), /Run if idle/);
  pi.tm("parent", "send-keys", "Enter");
  const result = await pi.tool();
  assert.match(result.input, /^Scheduled /);
  result.say("Saved");
  await until("settled", () => pane().includes("Saved"));
});

test("reload while a schedule refresh is pending leaves the new session usable", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pi-refresh-"));
  await mkdir(join(dir, "pi-schedule"));
  let lists = 0;
  const server = createServer(socket => receive(socket, message => {
    if (message.op === "hello") send(socket, { id: message.id, result: "connected" });
    if (message.op === "capabilities") send(socket, { id: message.id, result: { schedule: true, background: false } });
    // Leave the first request pending until shutdown closes its socket.
    if (message.op === "list" && ++lists > 1) send(socket, { id: message.id, result: { jobs: [], unique: true } });
  }));
  server.listen(join(dir, "pi-schedule/scheduler.sock"));
  await once(server, "listening");
  t.after(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: dir } });
  pi.start.say("Ready");
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  await until("pending refresh", () => lists === 1 && pane().includes("Ready"));
  pi.tm("parent", "send-keys", "/reload", "Enter");
  await until("reconnected", () => lists > 1 && pane().includes("Reloaded keybindings"));
  pi.tm("parent", "send-keys", "Continue after reload", "Enter");
  (await pi.input("Continue after reload")).say("Resumed");
  await until("next turn", () => pane().includes("Resumed"));
});

test("Pi requests consent in tool-call order", async t => {
  const f = await fixture(t);
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: f.dir } });
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.toolDelta(["First task", "Second task"].map((prompt, index) => ({ index, id: `call_${index}`, type: "function",
    function: { name: "schedule", arguments: JSON.stringify({ prompt, when: "in 1 minute" }) } })), true);
  await until("approval", () => pane().includes("Run if idle"));
  assert.match(pane(), /^\s*First task\s*$/m);
  pi.tm("parent", "send-keys", "Escape");
  await until("second approval", () => /^\s*Second task\s*$/m.test(pane()));
  pi.tm("parent", "send-keys", "Escape");
  (await pi.tool()).say("Cancelled");
});

for (const scenario of ["fresh project", "reload", "another writer", "follow-up", "model selector", "compaction", "changed worktree", "intercepted input"]) {
  test(`real Pi TUI: Run if idle with ${scenario}`, async t => {
    const f = await fixture(t);
    const monitor = await f.peer("observer");
    const extensions = [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")];
    const env = { XDG_RUNTIME_DIR: f.dir };
    if (scenario === "changed worktree") Object.assign(env, { GIT_DIR: join(f.dir, ".git"), GIT_WORK_TREE: f.dir });
    if (scenario === "intercepted input") {
      const hook = join(f.dir, "intercept.ts");
      await writeFile(hook, `export default pi => pi.on("input", (event, ctx) => {
        if (event.source === "extension") { ctx.ui.notify("Intercepted"); return { action: "handled" }; }
      });`);
      extensions.push(hook);
    }
    const pi = await sandbox(t, { subagents: false, freshSession: scenario === "fresh project", extensions, env,
      settings: scenario === "compaction" ? { compaction: { keepRecentTokens: 1 } } : {} });
    const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
    const pane = () => pi.tm("parent", "capture-pane", "-p");
    pi.start.call("schedule", { prompt: "Review notes", when: "in 1 minute", zone: "UTC" });
    await until("dialog", () => pane().includes("Run if idle") || pi.queue.length);
    assert.match(pane(), /Run if idle/);
    send("Down", "Enter");
    const result = await pi.tool();
    if (scenario === "follow-up") {
      send("Change the task", "Enter");
      await until("queued", () => pane().includes("Change the task"));
      result.say("Saved");
      (await pi.input("Change the task")).say("Changed");
    } else result.say("Saved");
    await until("settled", () => pane().includes(scenario === "follow-up" ? "Changed" : "Saved"));
    const job = scenario === "follow-up" ? (await monitor.request("list")).jobs[0] : await anchoredJob(monitor);
    if (scenario === "reload") {
      // The installed service's socket may not be ready until after Pi starts.
      const units = join(pi.dir, ".config/systemd/user");
      await mkdir(units, { recursive: true });
      await writeFile(join(units, "pi-schedule.service"), "# Managed by Pi Schedule\n");
      await rename(f.path, f.path + ".offline");
      send("/reload", "Enter");
      await until("extensions reloaded", () => pane().includes("Reloaded keybindings"));
      await rename(f.path + ".offline", f.path);
    }
    if (scenario === "another writer") {
      await appendFile(job.file, JSON.stringify({ type: "message", id: "different", parentId: job.anchor,
        message: { role: "user", content: "Change the task", timestamp: Date.now() } }) + "\n");
    }
    if (scenario === "model selector") {
      send("/model", "Enter");
      await until("model chooser", () => pane().includes("alternate"));
    }
    if (scenario === "compaction") {
      send("/compact", "Enter");
      (await pi.next("summary request", () => true)).say("Summarized prior work.");
      await until("compacted", () => pane().includes("Compacted from"));
    }
    if (scenario === "changed worktree") execFileSync("git", ["init", "-q", f.dir]);
    f.wake(job.at);
    if (scenario === "intercepted input") {
      await until("interception", () => pane().includes("Intercepted"));
      await until("uncertain delivery", () => pane().includes("Needs review"));
      await monitor.job(job.key, "review");
      assert.equal(pi.queue.length, 0);
      return;
    }
    if (scenario === "fresh project" || scenario === "reload") {
      (await pi.input("[Scheduled")).say("Reviewed");
      await monitor.job(job.key, "finished");
      return;
    }
    await monitor.job(job.key, "waiting");
    if (scenario === "model selector") {
      assert.match(pane(), /alternate/);
      send("Escape");
    }
    await until("approval", () => pane().includes("Run now"));
    if (scenario === "another writer" || scenario === "changed worktree") {
      send("Down", "Enter");
      await until("stale target rejected", () => pane().includes(scenario === "another writer" ? "Transcript changed" : "Worktree changed"));
      await monitor.job(job.key, "waiting");
    }
    assert.equal(pi.queue.length, 0);
  });
}

test("real Pi TUI: draft at deadline holds preapproval, then Run now starts one matching turn", async t => {
  const f = await fixture(t);
  const monitor = await f.peer("observer");
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: f.dir }, prompt: "Review the project in the morning" });
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.call("schedule", { prompt: "Review project", when: "in 1 minute", zone: "UTC" });
  await until("dialog", () => pane().includes("Run if idle"));
  send("Down", "Down", "Down", "Down", "Enter");
  await until("editor", () => pane().includes("Instruction to schedule"));
  send("C-u", "Review project notes", "Enter");
  await until("renewed consent", () => pane().includes("Review project notes") && pane().includes("→ Ask when due"));
  assert.deepEqual((await monitor.request("list")).jobs, []);
  send("Down", "Down", "Enter");
  await until("override", () => pane().includes("changes: No"));
  send("Down", "Enter");
  const result = await pi.tool();
  assert.match(result.input, /Run if idle/);
  result.say("Saved");
  await until("settled", () => pane().includes("Saved"));
  const job = await anchoredJob(monitor);
  assert.equal(job.dependsOnCodeChanges, false);
  send("Draft to preserve");
  await until("draft", () => pane().includes("Draft to preserve"));
  f.wake(job.at);
  await monitor.job(job.key, "waiting");
  assert.ok(pane().includes("Draft to preserve"));
  assert.equal(pi.queue.length, 0);
  send("C-u");
  await until("approval", () => pane().includes("Run now"));
  assert.match(pane(), /→ Back/);
  send("Down", "Enter");
  const due = await pi.input("[Scheduled");
  assert.match(due.input, /Review project notes/);
  assert.match(due.input, /Perform this instruction now/);
  due.say("Reviewed");
  const finished = await monitor.job(job.key, "finished");
  assert.ok(due.input.includes(finished.attempt));
  assert.match(pane(), /\[Scheduled ·/);
  assert.doesNotMatch(pane(), /Perform this instruction now/);
  assert.equal(pi.queue.length, 0);
});

test("real Pi TUI: shipping binds HEAD and destination, never offers unattended delivery", async t => {
  const f = await fixture(t);
  const monitor = await f.peer("observer");
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: f.dir, PATH: `${f.dir}:${process.env.PATH}` }, prompt: "Ship these changes at 20:00" });
  const git = (...args) => execFileSync("git", args, { cwd: pi.dir, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "main");
  const commit = () => git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-m", "fixture");
  commit();
  const sha = git("rev-parse", "HEAD");
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  pi.start.call("schedule", { prompt: "Deliver the changes", when: "in 1 minute", zone: "UTC" });
  await until("destination", () => pane().includes("which destination"));
  send("origin refs/heads/main", "Enter");
  await until("review", () => pane().includes("Ask when due"));
  assert.ok(!pane().includes("Run if idle"));
  send("Enter");
  const result = await pi.tool();
  result.say("Saved");
  await until("settled", () => pane().includes("Saved"));
  const [job] = (await monitor.request("list")).jobs;
  assert.equal(job.auto, false);
  assert.ok(job.prompt.includes(`${sha} to origin refs/heads/main`));
  commit();
  f.wake(job.at);
  await until("approval", () => pane().includes("Run now"));
  assert.match(pane(), /→ Back/);
  send("Down", "Enter");
  await until("changed HEAD", () => pane().includes("shipping commit changed"));
  await monitor.job(job.key, "waiting");
  // Move HEAD immediately after the preflight read, before Pi receives the grant.
  const next = git("rev-parse", "HEAD");
  git("update-ref", "HEAD", sha);
  await writeFile(join(f.dir, "git"), `#!/bin/sh
export PATH="\${PATH#*:}"
git "$@" || exit 1
if [ "$*" = 'rev-parse --verify HEAD' ]; then git update-ref HEAD ${next}; fi
`, { mode: 0o755 });
  send("/schedules", "Enter");
  await until("pending", () => pane().includes("1/1"));
  send("Enter");
  await until("retry", () => pane().includes("Run now"));
  send("Down", "Enter");
  await monitor.job(job.key, "review");
  assert.equal(git("rev-parse", "HEAD"), next);
  assert.equal(pi.queue.length, 0);
});

test("narrow schedule manager keeps selection visible, filters, confirms cancellation and refreshes", async t => {
  const f = await fixture(t);
  const other = await f.peer("session-123456", "/some/very/long/project/path/checkout");
  for (let i = 1; i <= 12; i++) await other.create(`job${i}`, { prompt: `Review notes ${i}` });
  const pi = await sandbox(t, { subagents: false, extensions: [resolve(import.meta.dirname, "../../extensions/schedule/index.ts")],
    env: { XDG_RUNTIME_DIR: f.dir } });
  pi.start.say("Ready");
  const send = (...keys) => pi.tm("parent", "send-keys", ...keys);
  const pane = () => pi.tm("parent", "capture-pane", "-p");
  await until("idle", () => pane().includes("Ready"));
  pi.tm("parent", "resize-window", "-x", "52", "-y", "18");
  send("/schedules", "Enter");
  await until("list", () => pane().includes("1/12"));
  send(...Array(11).fill("Down"));
  await until("last row", () => pane().includes("12/12") && pane().includes("Review notes 12"));
  assert.match(pane(), /› .*Scheduled/);
  pi.tm("parent", "resize-window", "-x", "174", "-y", "48");
  await until("expanded schedule list", () => pane().includes("12/12") && /╰─{128}╯/.test(pane()));
  assert.equal(pane().match(/checkout · 123456/g)?.length, 12);
  assert.match(pane(), /Review notes 12/);
  pi.tm("parent", "resize-window", "-x", "32", "-y", "16");
  await until("compact project and status", () => /› .*check… Planned/.test(pane()));
  assert.match(pane(), /tab history +esc/);
  pi.tm("parent", "resize-window", "-x", "52", "-y", "18");
  await until("restored selection", () => /› .*Scheduled/.test(pane()) && pane().includes("12/12"));
  send("notes 7");
  await until("filter", () => pane().includes("1/1") && pane().includes("Review notes 7"));
  send("Enter");
  await until("safe default", () => pane().includes("→ Back"));
  send("Enter");
  await until("restored filter", () => pane().includes("1/1") && pane().includes("Review notes 7"));
  send("Enter");
  await until("details", () => pane().includes("Cancel schedule"));
  send("Down", "Enter");
  await until("confirm", () => pane().includes("→ Keep schedule"));
  await other.job("job7", "scheduled");
  send("Down", "Enter");
  await other.job("job7", "cancelled");
  await until("empty", () => pane().includes("No matching schedules"));
  send("Tab");
  await until("history", () => pane().includes("Cancelled") && pane().includes("Review notes 7"));
  send("Tab", "C-u");
  await until("pending", () => pane().includes("1/11"));
  send("Enter");
  await until("watching", () => pane().includes("→ Back"));
  await other.request("cancel", await other.job("job1"));
  await until("stale dialog closed", () => pane().includes("1/10"));
  await other.create("long", { prompt: "Migration checklist\n" + "Check step\n".repeat(15) + "Verify the backup" });
  await until("live addition", () => pane().includes("1/11"));
  send("migration");
  await until("long prompt", () => pane().includes("Migration checklist"));
  send("Enter");
  await until("first page", () => pane().includes("→ Back") && pane().includes("Check step"));
  assert.ok(!pane().includes("Verify the backup"));
  send("PageDown");
  await until("second page", () => pane().includes("Verify the backup") && pane().includes("→ Back"));
  send("Escape");
  await until("back from long prompt", () => pane().includes("1/1"));
  send("Escape");
});
