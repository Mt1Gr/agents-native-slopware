import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkout } from "../checkout.ts";

test("only the exact clean main fast-forward is allowed", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "slopware-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
      { cwd, encoding: "utf8" },
    ).trim();
  git("init", "-q", "-b", "main");
  git("commit", "--allow-empty", "-qm", "one");
  const current = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-qm", "two");
  const legacy = git("rev-parse", "HEAD");
  mkdirSync(join(cwd, "pi-roam"));
  writeFileSync(join(cwd, "pi-roam/prepare.sh"), "");
  writeFileSync(join(cwd, "pi-roam/bundle.json"), "{}");
  git("add", "pi-roam");
  git("commit", "-qm", "bundle");
  const target = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", target);
  git("reset", "--quiet", "--hard", current);
  const repo = checkout(cwd);
  assert.equal(await repo.apply(target), false);
  git("remote", "add", "origin", "https://github.com/Mt1Gr/agents-native-slopware.git");
  git("update-ref", "refs/remotes/origin/main", legacy);
  assert.equal((await repo.check()).target, "");
  git("update-ref", "refs/remotes/origin/main", target);
  assert.deepEqual(await repo.check(), { current, target });
  assert.equal(await repo.apply(current), false);
  writeFileSync(join(cwd, "local"), "keep");
  assert.equal(await repo.apply(target), false);
  rmSync(join(cwd, "local"));
  git("switch", "-qc", "other");
  assert.equal(await repo.apply(target), false);
  git("switch", "-q", "main");
  await assert.rejects(
    repo.apply(target, async () => {
      throw Error("install failed");
    }),
    /install failed/,
  );
  const restarted = checkout(cwd);
  assert.deepEqual(await restarted.check(true), { current: target, target, previous: current });
  assert.equal(await restarted.apply(target, async (previous) => assert.equal(previous, current)), true);
  assert.equal(git("rev-parse", "HEAD"), target);
  assert.equal((await repo.check()).target, "");
  git("update-ref", "refs/remotes/origin/main", current);
  assert.equal(await repo.apply(current), false);
});
