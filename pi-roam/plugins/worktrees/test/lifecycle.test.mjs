import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { service } from "../service.ts";

async function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "roam-life-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const exec = promisify(execFile);
  const run = async (cwd, [cmd, ...args]) =>
    (
      await exec(cmd, args, {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_ALLOW_PROTOCOL: "file",
        },
      })
    ).stdout;
  const state = join(home, "state");
  const store = service(state);
  writeFileSync(join(state, "settings.json"), JSON.stringify({ default: { setup: false } }));
  for (const name of ["web", "api"]) {
    const root = join(home, name);
    await run(home, ["git", "init", "-qb", "main", root]);
    await run(root, [
      "git",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.org",
      "commit",
      "-qm",
      "seed",
      "--allow-empty",
    ]);
    await run(root, ["git", "remote", "add", "origin", root]);
  }
  const person = { kind: "person", person: "owner" };
  const agent = { kind: "agent", session: "task" };
  const request = (caller, action, cwd, paths = []) =>
    store.request({ workspace: "task", machine: "local", caller }, { home, run }, run, {
      action,
      cwd,
      paths,
      task: "task",
      name: "Sync schema",
    });
  const now = Date.now();
  let day = 0;
  t.mock.method(Date, "now", () => now + day * 86400000);
  const { folder } = await request(person, "prepare", join(home, "web"));
  await request(agent, "bind", folder);
  return {
    home,
    run,
    state,
    store,
    person,
    agent,
    request,
    folder,
    at: (value) => {
      day = value;
    },
  };
}

test("manual removal and expiry preserve ignored worktrees from a different repository", async (t) => {
  const { home, run, store, person, request, folder, at } = await fixture(t);
  const source = join(home, "web");
  writeFileSync(join(source, ".git/info/exclude"), "vendor/\n");
  const child = join(folder, "vendor");
  await run(join(home, "api"), ["git", "worktree", "add", "-qb", "foreign", child]);
  writeFileSync(join(child, "notes"), "other task");
  const [row] = (await request(person, "rows", source)).rows;
  assert.equal(row.dirty, false);
  await assert.rejects(request(person, "remove", source, [folder, row.branch]), /Nested/);
  at(31);
  await store.sweep(async () => ({ home, run }));
  assert.equal(readFileSync(join(child, "notes"), "utf8"), "other task");
  assert.equal((await run(child, ["git", "branch", "--show-current"])).trim(), "foreign");
});

test("a write after the expiry snapshot survives at the session path", async (t) => {
  const { home, run, state, store, folder, at } = await fixture(t);
  const old = new Date(Date.now() + 60000);
  at(31);
  let edited = false;
  await store.sweep(async () => ({
    home,
    run: async (cwd, args) => {
      const output = await run(cwd, args);
      if (!edited && args[0] === "bash" && cwd === folder) {
        writeFileSync(join(folder, "edit"), "just saved");
        utimesSync(join(folder, "edit"), old, old);
        edited = true;
      }
      return output;
    },
  }));
  assert.ok(edited);
  assert.equal(readFileSync(join(folder, "edit"), "utf8"), "just saved");
  at(32);
  await service(state).sweep(async () => ({ home, run }));
  assert.equal((await run(folder, ["git", "branch", "--show-current"])).trim(), "sync-schema");
});

test("a restart recovers an interrupted expiry without discarding the staged checkout", async (t) => {
  const { home, run, state, folder, at } = await fixture(t);
  at(31);
  await run(join(home, "web"), ["git", "worktree", "move", folder, `${folder}.expiring`]);
  writeFileSync(join(`${folder}.expiring`, "edit"), "recover me");
  await service(state).sweep(async () => ({ home, run }));
  assert.equal(readFileSync(join(folder, "edit"), "utf8"), "recover me");
});

test("expiry is per repository, survives restart and restores only the requested checkout", async (t) => {
  const { home, run, state, agent, request, folder, at } = await fixture(t);
  const {
    repositories: [, api],
  } = await request(agent, "add", folder, ["api"]);
  let store = service(state);
  const sweep = () => store.sweep(async () => ({ home, run }));
  at(29);
  writeFileSync(join(folder, "edit"), "keep");
  await sweep();
  assert.ok(existsSync(api.root));
  at(30);
  await sweep();
  store = service(state);
  const resume = (action, paths = []) =>
    store.request({ workspace: "task", machine: "local", caller: agent }, { home, run }, run, {
      action,
      cwd: folder,
      paths,
      task: "task",
      name: "Sync schema",
    });
  const resumed = await resume("bind");
  assert.deepEqual(
    resumed.repositories.map((r) => r.expired),
    [false, true],
  );
  assert.ok(!existsSync(api.root));
  assert.ok(existsSync(join(folder, "edit")));
  const restored = await resume("add", ["api"]);
  assert.equal(restored.repositories[1].recreated, true);
  assert.ok(existsSync(api.root));
  at(59);
  await sweep();
  assert.ok(!existsSync(folder));
  const primary = (await resume("bind")).repositories[0];
  assert.equal(primary.recreated, true);
  assert.equal(primary.folder, folder);
  assert.ok(existsSync(folder));
  assert.ok(!existsSync(join(folder, "edit")));
});
