import { createHash } from "node:crypto";
import { posix } from "node:path";
import { type Activity, activity } from "./activity.ts";
import type { Checkout, Repo, Run, Tree } from "./types.ts";

export class SourceUnavailable extends Error {
  readonly kind: "offline" | "unborn";
  constructor(message: string, kind: "offline" | "unborn" = "offline") {
    super(message);
    this.kind = kind;
  }
}

const marker = "refs/worktree/pi-roam";

function git(run: Run, cwd: string) {
  return async (...args: string[]) => (await run(cwd, ["git", ...args])).replace(/\n$/, "");
}

function key(common: string, origin: string) {
  // Accept ordinary network remotes only. Never put URL userinfo, query strings or local paths in a key.
  const remote = /^(?:(?:https?|ssh|git):\/\/)?(?:[^/]*@)?([\w.-]+)(?::\d+)?[/:]([\w./-]+)$/.exec(origin);
  if (remote && origin.includes(":")) {
    const parts = [
      remote[1].toLowerCase(),
      ...remote[2]
        .replace(/\/$/, "")
        .replace(/\.git$/, "")
        .split("/"),
    ];
    if (parts.length >= 3 && parts.every((part) => part && part !== "." && part !== "..")) return parts.join("/");
  }
  return `local/${createHash("sha256").update(common).digest("hex").slice(0, 24)}`;
}

export async function repository(run: Run, cwd: string): Promise<Repo | undefined> {
  const here = git(run, cwd);
  let paths: string;
  try {
    paths = await here("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir");
  } catch (error) {
    if (/fatal: not a git repository \(or any (?:of the )?parent/i.test(String(error))) return undefined;
    throw error;
  }
  const [root, common, extra] = paths.split("\n");
  if (!root || !common || extra !== undefined) throw new Error("Unsupported Git directory path");
  const prefix = (await here("rev-parse", "--show-prefix")).replace(/\/$/, "");
  const origin = (await here("remote")).split("\n").includes("origin")
    ? await here("remote", "get-url", "origin").catch(() => {
        throw new Error("Cannot read origin");
      })
    : "";
  return { root, common, prefix, key: key(common, origin) };
}

async function registrations(run: Run, repo: Repo) {
  const output = await git(run, repo.root)("worktree", "list", "--porcelain", "-z");
  const [primary, ...linked] = output
    .split("\0\0")
    .filter(Boolean)
    .map((record) => {
      const [path, ...fields] = record.split("\0");
      const branch = fields.find((field) => field.startsWith("branch refs/heads/"));
      return { root: path.slice("worktree ".length), branch: branch?.slice("branch refs/heads/".length) ?? "" };
    });
  return { primary, linked };
}

export async function list(run: Run, repo: Repo): Promise<Tree[]> {
  const { linked } = await registrations(run, repo);
  return Promise.all(
    linked.map(async (tree) => {
      const dirty = await git(run, tree.root)(
        "--no-optional-locks",
        "status",
        "--porcelain",
        "--untracked-files=normal",
      ).then(Boolean, () => true);
      return { ...tree, dirty };
    }),
  );
}

async function source(run: Run, repo: Repo, local: boolean) {
  const here = git(run, repo.root);
  const remote = (await here("remote")).split("\n").includes("origin");
  let trunk: string;
  if (!remote) {
    const branches = (await here("for-each-ref", "--format=%(refname:strip=2)", "refs/heads")).split("\n");
    if (!branches[0])
      throw new SourceUnavailable(
        "No local branch has a commit. Using the current folder edits your files directly.",
        "unborn",
      );
    if (!local) throw new SourceUnavailable("No origin configured. Use the local default branch instead?");
    trunk =
      ["main", "master", "trunk"].find((name) => branches.includes(name)) ??
      (await registrations(run, repo)).primary.branch;
    if (!branches.includes(trunk)) throw new Error("No local default branch");
  } else if (!local) {
    try {
      const head = await run(repo.root, ["git", "ls-remote", "--symref", "origin", "HEAD"], 30000);
      const branch = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(head)?.[1];
      const commit = /^([a-f0-9]{40}|[a-f0-9]{64})\tHEAD$/m.exec(head)?.[1];
      if (!branch || !commit || branch === "HEAD") throw new Error("Missing default branch");
      trunk = `origin/${branch}`;
      const ref = `refs/remotes/${trunk}`;
      if (await here("symbolic-ref", "--no-recurse", "-q", ref).catch(() => ""))
        throw new Error("Symbolic tracking ref");
      // Fetch without a destination: a tracking ref can become symbolic during transport.
      await run(
        repo.root,
        [
          "git",
          "fetch",
          "--no-tags",
          "--no-prune",
          "--no-recurse-submodules",
          "--no-write-fetch-head",
          "--refmap=",
          "origin",
          commit,
        ],
        60000,
      );
      await here("update-ref", "--no-deref", ref, commit);
      await here("symbolic-ref", "refs/remotes/origin/HEAD", ref);
      return { trunk, commit };
    } catch {
      // Git transport errors often contain the complete authenticated URL.
      throw new SourceUnavailable("Could not fetch origin’s default branch. Use the cached branch instead?");
    }
  } else {
    const ref = await here("symbolic-ref", "refs/remotes/origin/HEAD").catch(() => "");
    if (!ref.startsWith("refs/remotes/origin/")) throw new Error("No cached default branch for origin");
    trunk = ref.slice("refs/remotes/".length);
  }
  const ref = `refs/${remote ? "remotes" : "heads"}/${trunk}`;
  return { trunk, commit: await here("rev-parse", "--verify", `${ref}^{commit}`) };
}

async function deleteBranch(run: Run, cwd: string, branch: string, expected: string) {
  const here = git(run, cwd);
  const ref = `refs/heads/${branch}`;
  // update-ref alone would also delete a branch now checked out in another worktree.
  const state = await here("for-each-ref", "--format=%(objectname)%(worktreepath)%(symref)", ref);
  if (state === expected) await here("update-ref", "--no-deref", "-d", ref, expected);
}

export async function create(run: Run, repo: Repo, home: string, id: string, local: boolean): Promise<Checkout> {
  if (!/^[a-zA-Z0-9-]+$/.test(id) || !posix.isAbsolute(home)) throw new Error("Invalid worktree destination");
  const destination = posix.join(home, ".pi-roam/worktrees", repo.key, id);
  const branch = `pi-roam-${id}`;
  const { trunk, commit } = await source(run, repo, local);
  const here = git(run, repo.root);
  await here("branch", "--no-track", branch, commit);
  try {
    await here("worktree", "add", "--", destination, branch);
  } catch {
    await deleteBranch(run, repo.root, branch, commit);
    throw new Error(`Could not check out ${trunk} at ${destination}`);
  }
  const root = await git(run, destination)("rev-parse", "--show-toplevel");
  await git(run, root)("update-ref", "--no-deref", marker, "HEAD", "");
  if (repo.prefix) {
    const paths = await git(run, posix.join(root, repo.prefix))("rev-parse", "--show-toplevel", "--show-prefix").catch(
      () => "",
    );
    if (paths !== `${root}\n${repo.prefix}/`) {
      await remove(run, repo, root, branch, true);
      throw new Error(`Subdirectory ${repo.prefix} is unavailable on ${trunk}`);
    }
  }
  return { root, branch, trunk, commit };
}

async function verify(run: Run, repo: Repo, root: string, branch: string, managed: boolean) {
  const { primary, linked } = await registrations(run, repo);
  const tree = linked.find((tree) => tree.root === root);
  if (!tree || primary.root === root) throw new Error("Not a registered linked worktree");
  if (tree.branch !== branch) throw new Error("Worktree branch changed");
  const actual = await git(run, root)(
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
    "--symbolic-full-name",
    "HEAD",
  );
  if (actual !== `${root}\n${repo.common}\n${branch ? `refs/heads/${branch}` : "HEAD"}`)
    throw new Error("Worktree repository or branch changed");
  if (managed) {
    await git(run, root)("show-ref", "--verify", "--quiet", marker).catch(() => {
      throw new Error("Missing managed worktree marker");
    });
  }
  return { primary, linked };
}

export async function rename(run: Run, repo: Repo, root: string, branch: string, name: string): Promise<string> {
  if (!branch || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error("Expected a kebab-case branch name");
  await verify(run, repo, root, branch, true);
  const here = git(run, root);
  const head = await here("rev-parse", "HEAD");
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name}-${n}`;
    if (candidate === branch) return branch;
    // Reserve the name across machines/processes: branch -m checks existence before it takes its lock.
    const lock = `refs/pi-roam/rename/${candidate}`;
    try {
      await here("update-ref", "--no-deref", lock, head, "");
    } catch (error) {
      if (/already exists|File exists/.test(String(error))) continue;
      throw error;
    }
    try {
      const refs = [`refs/heads/${candidate}`, `refs/remotes/origin/${candidate}`];
      if (await here("for-each-ref", "--count=1", "--format=%(refname)", ...refs)) continue;
      await here("branch", "-m", "--", branch, candidate);
      await verify(run, repo, root, candidate, true);
      return candidate;
    } finally {
      await here("update-ref", "--no-deref", "-d", lock, head);
    }
  }
}

async function removable(run: Run, repo: Repo, root: string, branch: string, managed: boolean) {
  const { primary, linked } = await verify(run, repo, root, branch, managed);
  if ([primary, ...linked].some((tree) => tree.root.startsWith(`${root}/`))) throw new Error("Nested worktree");
  // Git only lists its own worktrees. Include ignored folders, without following symlinks.
  if (await run(root, ["find", ".", "-mindepth", "2", "-name", ".git", "-print", "-quit"])) {
    throw new Error("Nested Git checkout. Move it outside this worktree before removal.");
  }
  return primary;
}

export async function restoreStaged(run: Run, repo: Repo, root: string, branch: string) {
  const staged = `${root}.expiring`;
  await verify(run, repo, staged, branch, true);
  await run(repo.root, ["sh", "-c", 'test ! -e "$1" && test ! -L "$1"', "check", root]);
  await git(run, repo.root)("worktree", "move", "--", staged, root);
}

export async function expire(run: Run, repo: Repo, root: string, branch: string, snapshot: Activity) {
  const here = git(run, repo.root);
  const staged = `${root}.expiring`;
  await removable(run, repo, root, branch, true);
  // Move on the same filesystem before rechecking. New writes to the session path
  // can no longer land inside the directory passed to Git for forced removal.
  await run(repo.root, ["sh", "-c", 'test ! -e "$1" && test ! -L "$1"', "check", staged]);
  await here("worktree", "move", "--", root, staged);
  let changed: Activity | undefined;
  try {
    changed = await remove(run, repo, staged, branch, true, snapshot);
  } catch (error) {
    await restoreStaged(run, repo, root, branch);
    throw error;
  }
  if (changed) await restoreStaged(run, repo, root, branch);
  return changed;
}

export async function remove(
  run: Run,
  repo: Repo,
  root: string,
  branch: string,
  managed: boolean,
  force: boolean | Activity = false,
) {
  const primary = await removable(run, repo, root, branch, managed);
  const head = managed && branch ? await git(run, root)("rev-parse", "HEAD") : undefined;
  const here = git(run, primary.root);
  if (typeof force !== "boolean") {
    const latest = await activity(run, root, force);
    // A change between these two scans just happened, regardless of the file's mtime.
    if (latest !== force) return { ...latest, time: Date.now() };
  }
  await here("worktree", "remove", ...(force ? ["--force"] : []), "--", root);
  if (head) await deleteBranch(run, primary.root, branch, head);
}
