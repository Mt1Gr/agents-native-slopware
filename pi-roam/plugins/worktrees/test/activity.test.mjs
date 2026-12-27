import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { activity, setup } from "../activity.ts";

const exec = promisify(execFile);
async function run(cwd, [command, ...args], timeout) {
  return (await exec(command, args, { cwd, timeout })).stdout;
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "roam worktree-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args) => run(root, ["git", ...args]);
  await git("init", "-q");
  await git("config", "user.email", "test@example.org");
  await git("config", "user.name", "Test");
  await git("config", "commit.gpgSign", "false");
  await writeFile(join(root, ".gitignore"), "ignored/\n");
  await writeFile(join(root, "tracked"), "base");
  await git("add", ".");
  await git("commit", "-qm", "initial");
  return { root, git };
}

test("clean scans ignore Git bookkeeping, ignored files and touches; commits count", async (t) => {
  const { root, git } = await fixture(t);
  const start = Date.now();
  const first = await activity(run, root);
  assert.ok(first.time >= start && first.time <= Date.now());
  const previous = { ...JSON.parse(JSON.stringify(first)), time: 1000 };
  await mkdir(join(root, "ignored"));
  await writeFile(join(root, "ignored/chat"), "message");
  await utimes(join(root, "tracked"), 1, 1);
  await git("status");
  await git("branch", "elsewhere");
  assert.deepEqual(await activity(run, root, previous), previous);
  await git("commit", "--allow-empty", "-qm", "new head");
  const committed = await activity(run, root, previous);
  assert.equal(committed.time, Number(await git("log", "-1", "--format=%ct")) * 1000);
  assert.notEqual(committed.head, first.head);
});

test("repeated dirty edits use file time, not scan time, even when status is unchanged", async (t) => {
  const { root, git } = await fixture(t);
  let previous = { ...(await activity(run, root)), time: 1000 };
  let seconds = 100000;
  for (const name of ["tracked", "-new \nfile"]) {
    const path = join(root, name);
    for (const content of ["one", "two"]) {
      await writeFile(path, content);
      seconds += 86400;
      await utimes(path, seconds, seconds);
      previous = await activity(run, root, previous);
      assert.equal(previous.time, seconds * 1000);
      assert.deepEqual(await activity(run, root, previous), previous);
    }
    await git("add", "--", name);
    assert.deepEqual(await activity(run, root, previous), previous);
  }
  await writeFile(join(root, "tracked"), "new");
  await utimes(join(root, "tracked"), 1, 1);
  assert.ok((await activity(run, root, previous)).time > previous.time);
});

test("staged edits count even when the working file matches HEAD", async (t) => {
  const { root, git } = await fixture(t);
  const path = join(root, "tracked");
  let previous = { ...(await activity(run, root)), time: 1000 };
  for (const content of ["first", "second"]) {
    await writeFile(path, content);
    await git("add", "tracked");
    await writeFile(path, "base");
    assert.equal(await git("diff", "HEAD"), "");
    assert.equal(await git("show", ":tracked"), content);
    const current = await activity(run, root, previous);
    assert.notEqual(current.changes, previous.changes);
    assert.ok(current.time > previous.time);
    assert.deepEqual(await activity(run, root, current), current);
    previous = current;
  }
});

test("renames, deletes and changed dangling links count without following symlinks", async (t) => {
  const { root, git } = await fixture(t);
  let previous = await activity(run, root);
  async function changed() {
    const before = Date.now();
    const old = previous.changes;
    previous = await activity(run, root, previous);
    assert.notEqual(previous.changes, old);
    assert.ok(previous.time >= before - 1000);
    assert.deepEqual(await activity(run, root, previous), previous);
  }
  await git("mv", "tracked", "moved");
  await changed();
  await rm(join(root, "moved"));
  await changed();
  await symlink("missing", join(root, "link"));
  await changed();
  await rename(join(root, "link"), join(root, "renamed"));
  await changed();
  await rm(join(root, "renamed"));
  await changed();
});

test("an unreadable worktree or truncated output cannot confirm inactivity", async (t) => {
  const { root } = await fixture(t);
  const previous = await activity(run, root);
  await assert.rejects(activity(async () => "", root, previous));
  await writeFile(join(root, "tracked"), "unreadable");
  await chmod(join(root, "tracked"), 0);
  if (process.getuid() !== 0) await assert.rejects(activity(run, root, previous));
  await rm(join(root, ".git"), { recursive: true });
  await assert.rejects(activity(run, root, previous));
});

test("setup prefers the first marked t3 script and never falls back after failure", async (t) => {
  const { root } = await fixture(t);
  await mkdir(join(root, ".agents"));
  const fallback = join(root, ".agents/setup");
  await writeFile(fallback, "#!/bin/sh\necho fallback > result\n");
  assert.equal(await setup(run, root), "skipped");
  await chmod(fallback, 0o755);
  await writeFile(join(root, "t3.json"), '{"scripts":[]}');
  assert.equal(await setup(run, root), "succeeded");
  assert.equal(await readFile(join(root, "result"), "utf8"), "fallback\n");
  const configure = (command) =>
    writeFile(
      join(root, "t3.json"),
      JSON.stringify({
        scripts: [
          { command: "exit 1" },
          { command, runOnWorktreeCreate: true, async: false },
          { command: "exit 2", runOnWorktreeCreate: true },
        ],
      }),
    );
  await configure("echo first > result");
  assert.equal(await setup(run, root), "succeeded");
  await configure("echo setup-failed >&2; exit 3");
  await assert.rejects(setup(run, root), /setup-failed/);
  assert.equal(await readFile(join(root, "result"), "utf8"), "first\n");
});
