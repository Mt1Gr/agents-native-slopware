import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { writeCapabilities } from "../../automation/capabilities.mjs";
import { client } from "../../automation/protocol.mjs";

// A real scheduler in a separate process, with only the wall clock controlled.
const service = `
  import { serve } from './service.mjs';
  const [dir, path] = process.argv.slice(1);
  let now = 0;
  const server = await serve(dir, path, () => now);
  process.on('message', () => { now = 60000; server.resume(); });
  process.send('ready');`;

for (const cut of ["before authorization", "before send", "before push", "after push"]) {
  test(`SIGKILL ${cut}: never replay a shipping attempt`, { timeout: 15000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pi-crash-"));
    const path = join(dir, "scheduler.sock");
    const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
    git("init", "-b", "main");
    git("init", "--bare", "remote.git");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-m", "fixture");
    const sha = git("rev-parse", "HEAD");
    let child, socket, request;
    t.after(async () => {
      socket?.close();
      if (child?.kill()) await once(child, "exit");
      rmSync(dir, { recursive: true, force: true });
    });
    async function open() {
      child = spawn(process.execPath, ["--input-type=module", "-e", service, dir, path], {
        cwd: resolve(import.meta.dirname, "../../automation"),
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      await once(child, "message");
      socket = client(
        path,
        () => {},
        () => {},
      );
      const token = await socket.request("hello", { session: "A", file: join(dir, "a.jsonl"), cwd: dir, tree: dir });
      request = (op, data) => socket.request(op, { token, key: "job", ...data });
    }
    async function due() {
      child.send("wake");
      for (;;) {
        const [job] = (await request("list")).jobs;
        if (job.status !== "scheduled") return job;
        await sleep(10);
      }
    }
    await open();
    await request("create", {
      prompt: `Push ${sha} to remote.git main`,
      commit: sha,
      shipping: true,
      auto: false,
      at: 60000,
      zone: "UTC",
      dependsOnCodeChanges: true,
      exact: false,
    });
    const job = await due();
    let grants = 0,
      sends = 0,
      pushes = 0;
    async function deliver(stop) {
      const grant = await request("run", { revision: job.revision, confirmed: true });
      assert.ok(grant.attempt);
      grants++;
      if (stop === "before send") return;
      sends++;
      if (stop === "before push") return;
      pushes++;
      git("push", "./remote.git", `${sha}:refs/heads/main`);
    }
    if (cut !== "before authorization") await deliver(cut);
    child.kill("SIGKILL");
    await once(child, "exit");
    await open();
    const recovered = await due();
    if (cut === "before authorization") {
      assert.equal(recovered.status, "due");
      await assert.rejects(request("run", { revision: recovered.revision }), /Approval/);
    } else {
      assert.equal(recovered.status, "review");
      await assert.rejects(deliver(), /changed/);
      await assert.rejects(request("run", { revision: recovered.revision, confirmed: true }), /no longer pending/);
    }
    const refs = git("ls-remote", "./remote.git", "refs/heads/main");
    t.diagnostic(JSON.stringify({ cut, grants, sends, pushes, refs, status: recovered.status }));
    assert.equal(grants, Number(cut !== "before authorization"));
    assert.equal(sends, Number(cut.includes("push")));
    assert.equal(pushes, Number(cut === "after push"));
    assert.equal(refs, pushes ? `${sha}\trefs/heads/main` : "");
  });
}

test("SIGKILL during a trusted command parks the assignment instead of repeating it", { timeout: 15000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-command-"));
  writeCapabilities(dir, { schedule: false, background: true });
  const path = join(dir, "scheduler.sock");
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--allow-empty", "-m", "fixture");
  const command = "echo ran >> receipt; sleep 1";
  const script = `
    import { serve } from './service.mjs';
    import { openRunner } from '../extensions/background/runner.mjs';
    import { createModels } from '@earendil-works/pi-ai/models';
    import { fauxProvider, fauxToolCall, fauxAssistantMessage } from '@earendil-works/pi-ai/providers/faux';
    const [dir, path, command] = process.argv.slice(1);
    const models = createModels(), faux = fauxProvider({ models: [{ id: 'one' }] });
    models.setProvider(faux.provider);
    models.settleCredentialWrites = async () => {};
    faux.setResponses([fauxAssistantMessage(fauxToolCall('bash', { command }), { stopReason: 'toolUse' })]);
    await serve(dir, path, Date.now, { openRunner, subscriptionModels: async () => models });
    process.send('ready');`;
  let child, socket;
  t.after(async () => {
    socket?.close();
    if (child?.kill()) await once(child, "exit");
    rmSync(dir, { recursive: true, force: true });
  });
  async function open() {
    child = spawn(process.execPath, ["--input-type=module", "-e", script, dir, path, command], {
      cwd: resolve(import.meta.dirname, "../../automation"),
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    await once(child, "message");
    socket = client(
      path,
      () => {},
      () => {},
    );
    const token = await socket.request("hello", {
      session: "A",
      file: join(dir, "a.jsonl"),
      cwd: dir,
      tree: dir,
      profile: dir,
    });
    return (action, data) => socket.request("background", { token, action, api: 2, ...data });
  }
  const start = await open();
  const { id } = await start("start", {
    key: "launch",
    plan: {
      name: "Test",
      prompt: "Run once",
      model: "one",
      provider: "faux",
      base: git("rev-parse", "HEAD"),
      commands: [command],
      minutes: 1,
      maxTurns: 3,
      profile: dir,
      exact: false,
      zone: "UTC",
      at: 0,
    },
  });
  const receipt = join(dir, id, "receipt");
  while (!existsSync(receipt)) await sleep(10);
  child.kill("SIGKILL");
  await once(child, "exit");
  const recovered = await open();
  const row = await recovered("get", { agent: id });
  assert.equal(row.status, "review");
  assert.ok(row.result.includes(command));
  await assert.rejects(recovered("review", { agent: id, revision: row.revision }), /unavailable/);
  assert.equal(readFileSync(receipt, "utf8"), "ran\n");
});

for (const cut of ["before", "after"]) {
  test(`SIGKILL ${cut} admission reconciles the receipt before checking expiry`, { timeout: 15000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pi-dispatch-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const script = `
      import { openJobs } from '../extensions/schedule/jobs.mjs';
      import { supervisor } from '../extensions/background/supervisor.mjs';
      import { dispatch } from './dispatch.mjs';
      const [dir, cut] = process.argv.slice(1);
      let time = 0;
      const now = () => time, changed = () => {};
      const jobs = await openJobs(dir + '/jobs.sqlite', changed, now);
      const agents = supervisor(dir, changed, now);
      const peer = { owner: { session: 'test', file: '/session', tree: dir }, profile: dir };
      const admit = agents.admit;
      agents.admit = input => {
        if (cut === 'after') admit(input);
        process.kill(process.pid, 'SIGKILL');
      };
      const bridge = dispatch(jobs, agents, now, changed);
      await bridge.request(peer, { action: 'schedule', key: 'once', plan: {
        name: 'Review', prompt: 'Review parser', provider: 'faux', model: 'one', base: null, commands: [],
        profile: dir, minutes: 10, maxTurns: 5, at: 60000, zone: 'UTC', exact: true } }, true);
      time = 119999;
      await bridge.drain();`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script, dir, cut], {
      cwd: resolve(import.meta.dirname, "../../automation"),
      stdio: ["ignore", "ignore", "inherit"],
    });
    assert.deepEqual(await once(child, "exit"), [null, "SIGKILL"]);
    const { openJobs } = await import("../../extensions/schedule/jobs.mjs");
    const { supervisor } = await import("../../extensions/background/supervisor.mjs");
    const { dispatch } = await import("../../automation/dispatch.mjs");
    const now = () => 120000,
      changed = () => {};
    const jobs = await openJobs(join(dir, "jobs.sqlite"), changed, now);
    const agents = supervisor(dir, changed, now);
    try {
      const bridge = dispatch(jobs, agents, now, changed);
      const [intent] = await jobs.list();
      assert.equal(intent.status, "dispatching");
      const prior = agents.receipt(intent);
      await bridge.recover();
      await bridge.drain();
      await bridge.drain();
      assert.equal((await jobs.list())[0].status, cut === "after" ? "dispatched" : "review");
      assert.equal(!!prior, cut === "after");
      assert.deepEqual(agents.receipt(intent), prior);
      if (prior) {
        assert.deepEqual(agents.admit(intent), prior);
        assert.throws(() => agents.admit({ ...intent, approval: intent.approval + 1 }), /mismatch/);
      }
    } finally {
      await agents.close();
      await jobs.close();
    }
  });
}
