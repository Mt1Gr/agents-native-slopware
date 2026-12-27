import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { create, list, remove, rename, repository, SourceUnavailable } from "../git.ts";

const exec = promisify(execFile);
async function run(cwd, [cmd, ...args], timeout) {
  assert.ok(cmd === "git" || cmd === "find");
  const env = {
    PATH: process.env.PATH,
    GIT_CEILING_DIRECTORIES: tmpdir(),
    GIT_ALLOW_PROTOCOL: "file",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  if (cmd === "find") return (await exec(cmd, args, { cwd, env, timeout })).stdout;
  return (
    await exec(cmd, ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args], { cwd, env, timeout })
  ).stdout;
}
const git = async (cwd, ...args) => (await run(cwd, ["git", ...args])).trimEnd();

async function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "roam worktrees "));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const root = join(home, "source repo");
  await git(home, "init", "-qb", "trunk", root);
  mkdirSync(join(root, "sub dir"));
  writeFileSync(join(root, "sub dir/file"), "initial");
  await git(root, "add", ".");
  await git(root, "commit", "-qm", "initial");
  return { home, root, repo: await repository(run, root) };
}

test("discovery distinguishes non-repos and errors; remote keys omit credentials and reject traversal", async (t) => {
  const { home, root, repo } = await fixture(t);
  assert.equal(await repository(run, home), undefined);
  await assert.rejects(repository(run, join(home, "missing")), /ENOENT/);
  assert.match(repo.key, /^local\/[a-f0-9]+$/);
  await git(root, "remote", "add", "origin", "https://user:password@host.example/Team/Project.git");
  for (const url of [
    "https://user:password@host.example/Team/Project.git",
    "git@host.example:Team/Project.git",
    "ssh://git@host.example:2222/Team/Project",
  ]) {
    await git(root, "remote", "set-url", "origin", url);
    assert.equal((await repository(run, root)).key, "host.example/Team/Project");
  }
  await git(root, "remote", "set-url", "origin", "https://host.example/../../escape.git");
  assert.equal((await repository(run, root)).key, repo.key);
});

test("fresh default updates tracking only, preserves dirty checkout, offline requires explicit cached retry", async (t) => {
  const { home, root } = await fixture(t);
  const remote = join(home, "origin.git");
  const base = join(home, "dirty base");
  await git(home, "clone", "--bare", root, remote);
  await git(home, "clone", remote, base);
  const repo = await repository(run, join(base, "sub dir"));
  assert.equal(repo.common, join(base, ".git"));
  assert.equal(repo.prefix, "sub dir");
  const stale = await git(base, "rev-parse", "HEAD");
  writeFileSync(join(base, "sub dir/file"), "personal");
  writeFileSync(join(base, "other"), "untracked");
  await git(root, "switch", "-c", "new-default");
  writeFileSync(join(root, "sub dir/file"), "published");
  await git(root, "commit", "-qam", "publish");
  await git(root, "push", remote, "new-default");
  await git(remote, "symbolic-ref", "HEAD", "refs/heads/new-default");
  const latest = await git(root, "rev-parse", "HEAD");
  const id = randomUUID();
  const fresh = await create(run, repo, home, id, false);
  assert.equal(fresh.root, join(home, ".pi-roam/worktrees", repo.key, id));
  assert.equal(fresh.trunk, "origin/new-default");
  assert.equal(fresh.commit, latest);
  assert.equal(await git(fresh.root, "branch", "--show-current"), fresh.branch);
  assert.equal(await git(fresh.root, "rev-parse", "HEAD"), latest);
  assert.equal(await git(base, "rev-parse", fresh.trunk), latest);
  assert.equal(await git(base, "rev-parse", "HEAD"), stale);
  assert.equal(readFileSync(join(base, "sub dir/file"), "utf8"), "personal");
  assert.equal(readFileSync(join(base, "other"), "utf8"), "untracked");
  const linked = await repository(run, fresh.root);
  assert.equal(linked.key, repo.key);
  assert.equal(linked.common, repo.common);
  assert.deepEqual(await list(run, linked), [{ root: fresh.root, branch: fresh.branch, dirty: false }]);
  await git(base, "remote", "set-url", "origin", join(home, "missing-secret"));
  await assert.rejects(
    create(run, repo, home, randomUUID(), false),
    (error) => error instanceof SourceUnavailable && !String(error).includes("secret"),
  );
  const cached = await create(run, repo, home, randomUUID(), true);
  assert.equal(cached.commit, latest);
  assert.equal((await list(run, repo)).length, 2);
  await git(remote, "branch", fresh.branch);
  await remove(run, repo, fresh.root, fresh.branch, true);
  assert.equal(await git(remote, "rev-parse", fresh.branch), latest);
  await git(base, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
  await assert.rejects(create(run, repo, home, randomUUID(), true), /No cached default/);
});

test("no origin requires consent; failed checkout or absent subdirectory leaves no branch or worktree", async (t) => {
  const { home, root, repo } = await fixture(t);
  await assert.rejects(create(run, repo, home, randomUUID(), false), SourceUnavailable);
  mkdirSync(join(root, "personal"));
  const sub = await repository(run, join(root, "personal"));
  await assert.rejects(create(run, sub, home, randomUUID(), true), /Subdirectory/);
  writeFileSync(join(home, "blocked"), "occupied");
  await assert.rejects(create(run, repo, join(home, "blocked"), randomUUID(), true));
  assert.deepEqual(await list(run, repo), []);
  assert.equal(await git(root, "branch", "--list"), "* trunk");
});

test("concurrent renames avoid existing and competing names; removal protects original and unmanaged branches", async (t) => {
  const { home, root, repo } = await fixture(t);
  await git(root, "branch", "fix-bug");
  const a = await create(run, repo, home, randomUUID(), true);
  const b = await create(run, repo, home, randomUUID(), true);
  await assert.rejects(rename(run, repo, a.root, a.branch, "Bad--Name"), /kebab/);
  await assert.rejects(rename(run, repo, a.root, b.branch, "valid"), /branch/);
  const names = await Promise.all([a, b].map((tree) => rename(run, repo, tree.root, tree.branch, "fix-bug")));
  assert.deepEqual([...names].sort(), ["fix-bug-2", "fix-bug-3"]);
  assert.equal(await git(root, "for-each-ref", "refs/pi-roam"), "");
  await assert.rejects(remove(run, repo, root, "trunk", true), /linked/);
  await assert.rejects(remove(run, repo, a.root, a.branch, true), /branch/);
  await assert.rejects(remove(run, repo, join(a.root, "sub dir"), names[0], true), /linked/);
  writeFileSync(join(a.root, "untracked"), "dirty");
  assert.equal((await list(run, repo)).find((tree) => tree.root === a.root).dirty, true);
  await assert.rejects(remove(run, repo, a.root, names[0], true));
  await remove(run, repo, a.root, names[0], true, true);
  assert.equal(existsSync(a.root), false);
  assert.equal(await git(root, "branch", "--list", names[0]), "");
  await remove(run, repo, b.root, names[1], false);
  assert.equal(await git(root, "branch", "--list", names[1]), `  ${names[1]}`);
  assert.equal(await git(root, "branch", "--show-current"), "trunk");
  assert.deepEqual(await list(run, repo), []);
});

test("fetch never follows symbolic tracking refs into local branches, even during transport", async (t) => {
  const { home, root, repo } = await fixture(t);
  const remote = join(home, "origin.git");
  await git(home, "clone", "--bare", root, remote);
  await git(root, "remote", "add", "origin", remote);
  const published = await git(root, "rev-parse", "HEAD");
  await git(root, "commit", "--allow-empty", "-qm", "local only");
  const local = await git(root, "rev-parse", "HEAD");
  await git(root, "branch", "personal");
  const ref = "refs/remotes/origin/trunk";
  await git(root, "symbolic-ref", ref, "refs/heads/personal");
  await assert.rejects(create(run, repo, home, randomUUID(), false), SourceUnavailable);
  assert.equal(await git(root, "rev-parse", "personal"), local);
  await git(root, "symbolic-ref", "--delete", ref);
  const race = async (cwd, argv) => {
    if (argv[1] === "fetch") await git(root, "symbolic-ref", ref, "refs/heads/personal");
    return run(cwd, argv);
  };
  const tree = await create(race, repo, home, randomUUID(), false);
  assert.equal(tree.commit, published);
  assert.equal(await git(root, "rev-parse", "personal"), local);
  assert.equal(await git(root, "rev-parse", ref), published);
});

test("managed operations reject a replacement at the same physical path on the same branch", async (t) => {
  const { home, root, repo } = await fixture(t);
  const alias = join(home, "alias");
  symlinkSync(home, alias);
  const tree = await create(run, repo, alias, randomUUID(), true);
  assert.equal(tree.root, (await list(run, repo))[0].root);
  await git(root, "worktree", "remove", tree.root);
  await git(root, "worktree", "add", tree.root, tree.branch);
  writeFileSync(join(tree.root, "notes"), "personal");
  await assert.rejects(rename(run, repo, tree.root, tree.branch, "new-name"), /marker/);
  await assert.rejects(remove(run, repo, tree.root, tree.branch, true), /marker/);
  assert.equal(readFileSync(join(tree.root, "notes"), "utf8"), "personal");
});

test("removing a parent cannot erase a nested registered worktree", async (t) => {
  const { home, root, repo } = await fixture(t);
  const tree = await create(run, repo, home, randomUUID(), true);
  const child = join(tree.root, "child");
  await git(root, "worktree", "add", "-b", "child", child);
  writeFileSync(join(child, "notes"), "personal");
  await assert.rejects(remove(run, repo, tree.root, tree.branch, true), /Nested/);
  assert.equal(readFileSync(join(child, "notes"), "utf8"), "personal");
});

test("cleanup preserves a branch advanced after removal or failed checkout", async (t) => {
  const { home, root, repo } = await fixture(t);
  const tree = await create(run, repo, home, randomUUID(), true);
  const other = await git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "personal");
  const race = async (cwd, argv) => {
    if (argv[1] !== "worktree" || !["add", "remove"].includes(argv[2])) return run(cwd, argv);
    try {
      return await run(cwd, argv);
    } finally {
      await git(root, "branch", "-f", tree.branch, other);
    }
  };
  await remove(race, repo, tree.root, tree.branch, true);
  assert.equal(await git(root, "rev-parse", tree.branch), other);
  await git(root, "branch", "-D", tree.branch);
  writeFileSync(join(home, "blocked"), "occupied");
  await assert.rejects(
    create(race, repo, join(home, "blocked"), tree.branch.slice("pi-roam-".length), true),
    /check out/,
  );
  assert.equal(await git(root, "rev-parse", tree.branch), other);
});

test("rename avoids tracked origin names and detects a concurrent checkout", async (t) => {
  const { home, root, repo } = await fixture(t);
  const tree = await create(run, repo, home, randomUUID(), true);
  await git(root, "update-ref", "refs/remotes/origin/topic", "HEAD");
  const branch = await rename(run, repo, tree.root, tree.branch, "topic");
  assert.equal(branch, "topic-2");
  const race = async (cwd, argv) => {
    if (argv[2] === "-m") await git(cwd, "switch", "-c", "personal");
    return run(cwd, argv);
  };
  await assert.rejects(rename(race, repo, tree.root, branch, "new-name"), /branch changed/);
  assert.equal(await git(tree.root, "branch", "--show-current"), "personal");
  assert.equal(await git(root, "for-each-ref", "refs/pi-roam"), "");
});
