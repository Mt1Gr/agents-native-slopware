import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { client } from "../../extensions/schedule/protocol.mjs";

// A real scheduler in a separate process, with only the wall clock controlled.
const service = `
  import { serve } from './service.mjs';
  const [dir, path] = process.argv.slice(1);
  let now = 0;
  const server = await serve(dir, path, () => now);
  process.on('message', () => { now = 60000; server.resume(); });
  process.send('ready');`;

for (const cut of ["before authorization", "before send", "before push", "after push"]) {
  test(`SIGKILL ${cut}: never replay a shipping attempt`, { timeout: 15000 }, async t => {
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
        cwd: resolve(import.meta.dirname, "../../extensions/schedule"), stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      await once(child, "message");
      socket = client(path, () => {}, () => {});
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
    await request("create", { prompt: `Push ${sha} to remote.git main`, commit: sha, shipping: true, auto: false,
      at: 60000, zone: "UTC", dependsOnCodeChanges: true, exact: false });
    const job = await due();
    let grants = 0, sends = 0, pushes = 0;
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
