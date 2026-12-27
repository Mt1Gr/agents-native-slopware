import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanup, diff, prepareWorkspace, workspaceTools } from "../../extensions/background/workspace.mjs";

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "commit.gpgSign=false", "-c", "user.name=Test", "-c", "user.email=test@example.org", ...args],
    {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH },
    },
  ).trim();
}

function fixture(t, edit = true) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pi-agent-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tree = join(dir, "project");
  mkdirSync(tree);
  writeFileSync(join(tree, "file"), "original\n");
  const job = { tree, id: randomUUID(), base: null, commands: [] };
  if (edit) {
    git(tree, "init", "-q");
    git(tree, "add", "file");
    git(tree, "commit", "-qm", "base");
    job.base = git(tree, "rev-parse", "HEAD");
    writeFileSync(join(tree, "file"), "local\n");
  }
  job.cwd = prepareWorkspace(job, dir);
  const events = [];
  const tools = workspaceTools(job, {
    begin(description) {
      events.push(description);
      return events.length;
    },
    end(id) {
      events.push(id);
    },
    async approve(command, signal) {
      events.push([command, signal]);
      return command === "pwd";
    },
  });
  async function call(name, args, abortSignal) {
    const result = await tools.find((tool) => tool.name === name).execute(args, {}, { abortSignal });
    return result.output[0].text;
  }
  return { dir, job, call, events, tools };
}

test("read-only folders expose only scoped read and literal search", async (t) => {
  const { dir, job, call, tools } = fixture(t, false);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["read", "search"],
  );
  assert.equal(await call("read", { path: "file" }), "original\n");
  writeFileSync(join(dir, "private"), "original outside");
  symlinkSync(dir, join(job.cwd, "link"));
  mkdirSync(join(job.cwd, ".git"));
  writeFileSync(join(job.cwd, ".git", "config"), "original metadata");
  for (const path of ["../private", join(dir, "private"), "link/private", ".git/config"]) {
    await assert.rejects(call("read", { path }));
  }
  assert.equal(await call("search", { query: "original" }), "file:1:original\n");
  assert.throws(() => cleanup(job));
});

test("detached work survives resume; cleanup requires preserved changes and commits", async (t) => {
  const { dir, job, call, events } = fixture(t);
  const { cwd, tree } = job;
  await call("edit", { path: "file", oldText: "original", newText: "revision" });
  await call("write", { path: "sub/new", content: "new" });
  assert.deepEqual(events, ["edit file", 1, "write sub/new", 3]);
  assert.equal(readFileSync(join(tree, "file"), "utf8"), "local\n");
  assert.equal(prepareWorkspace(job, dir), cwd);
  assert.match(diff(job), /sub\/new[\s\S]*\+revision/);
  assert.throws(() => cleanup(job), /changes/);
  git(cwd, "add", ".");
  git(cwd, "commit", "-qm", "result");
  assert.throws(() => cleanup(job), /commits/);
  assert.match(diff(job), /\+revision/);
  git(cwd, "branch", "saved");
  assert.throws(() => cleanup({ ...job, id: randomUUID() }));
  assert.throws(() => cleanup({ ...job, cwd: tree }));
  cleanup(job);
  assert.throws(() => prepareWorkspace(job, dir), /missing/);
  assert.equal(existsSync(cwd), false);
});

test("cleanup refuses ignored files and unrelated linked worktrees", (t) => {
  const { dir, job } = fixture(t);
  writeFileSync(join(job.tree, ".git", "info", "exclude"), "ignored\n");
  writeFileSync(join(job.cwd, "ignored"), "preserve me");
  assert.throws(() => cleanup(job), /changes/);
  const cwd = join(dir, "other");
  git(job.tree, "worktree", "add", "-q", "--detach", cwd, job.base);
  assert.throws(() => cleanup({ ...job, cwd }));
  assert.ok(existsSync(cwd));
});

test("writes reject links and Git paths; large previews stay bounded", async (t) => {
  const { job, call } = fixture(t);
  symlinkSync(job.tree, join(job.cwd, "link"));
  symlinkSync(join(job.tree, "file"), join(job.cwd, "alias"));
  for (const path of ["link/file", "alias", ".git", "sub/.git/config", "../outside"]) {
    await assert.rejects(call("write", { path, content: "bad" }));
  }
  assert.equal(readFileSync(join(job.tree, "file"), "utf8"), "local\n");
  await call("write", { path: "file", content: "x".repeat(100000) });
  for (const preview of [diff(job), await call("read", { path: "file" })]) {
    assert.ok(preview.length < 40000);
    assert.match(preview, /truncated/);
  }
});

test("only exact commands bypass approval, with restricted environment and cancellation", async (t) => {
  const { job, call, events } = fixture(t);
  const controller = new AbortController();
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The shell expands HOME.
  const command = 'printf "%s" "${HOME-unset}"';
  job.commands.push(command, "sleep 10");
  assert.equal(await call("bash", { command }), "unset");
  await assert.rejects(call("bash", { command: command + "; true" }, controller.signal), /not approved/);
  assert.equal((await call("bash", { command: "pwd" }, controller.signal)).trim(), job.cwd);
  assert.deepEqual(events, [command, 1, [command + "; true", controller.signal], ["pwd", controller.signal], "pwd", 5]);
  const running = call("bash", { command: "sleep 10" }, controller.signal);
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(running, /Cancelled/);
  assert.equal(events.at(-1), 7);
});
