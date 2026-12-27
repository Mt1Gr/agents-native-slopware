import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { type Caller, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { type Activity, activity, setup } from "./activity.ts";
import { create, expire, list, remove, rename, repository, restoreStaged, SourceUnavailable } from "./git.ts";
import type { Checkout, Repo, Run } from "./types.ts";

export type Scope = { workspace: WorkspaceId; machine: MachineId; caller: Caller };
type Request = { action: string; cwd: string; paths: readonly string[]; task: string; name: string };
type Entry = Checkout &
  Scope & {
    repo: Repo;
    tasks: string[];
    managed: boolean;
    manual?: boolean;
    named?: boolean;
    expired: boolean;
    bases?: Record<string, Pick<Checkout, "branch" | "commit" | "trunk">>;
    recreated?: boolean;
    setup: string;
    activity?: Activity;
    created: number;
    owner: string;
  };
type Target = { run: Run; home: string };
const day = 86400000;

function read<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

function taskName(prompt: string) {
  if (/^[a-z0-9]{1,24}(?:-[a-z0-9]{1,24}){0,3}$/.test(prompt)) return prompt;
  const words =
    prompt
      .replace(/(?:^|\s)@\S+/g, "")
      .toLowerCase()
      .match(/[a-z0-9]+/g) ?? [];
  return words
    .filter(
      (word) => !/^(?:a|an|the|in|on|to|please|can|you|i|we|for|this|and|of|is|my|could|would|want|us)$/.test(word),
    )
    .slice(0, 4)
    .map((word) => word.slice(0, 24))
    .join("-");
}

export function service(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, "inventory.json");
  const modes = join(dir, "projects.json");
  function mode(project: WorkspaceId, value?: string) {
    const projects = read<Record<string, string>>(modes, {});
    if (value !== undefined) {
      if (value === "auto") delete projects[project];
      else if (value === "enabled" || value === "disabled") projects[project] = value;
      else throw Error("Invalid Worktrees mode");
      writeFileSync(`${modes}.new`, JSON.stringify(projects), { mode: 0o600 });
      renameSync(`${modes}.new`, modes);
    }
    return projects[project] ?? "auto";
  }
  const entries = read<Entry[]>(file, []);
  for (const entry of entries) if (entry.setup === "running") entry.setup = "interrupted";
  function save() {
    writeFileSync(`${file}.new`, JSON.stringify(entries), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }
  function settings(owner: string, change?: { days: number } | { setup: boolean }) {
    const path = join(dir, "settings.json");
    const prefs = read<Record<string, { days?: number; setup?: boolean }>>(path, {});
    if (change) prefs[owner] = { ...prefs[owner], ...change };
    const { days = 30, setup = true } = prefs[owner] ?? prefs.default ?? {};
    if (!Number.isInteger(days) || days < 1 || days > 30 || typeof setup !== "boolean")
      throw Error("Invalid Worktrees settings");
    if (change) {
      writeFileSync(`${path}.new`, JSON.stringify(prefs), { mode: 0o600 });
      renameSync(`${path}.new`, path);
    }
    return { days, setup };
  }
  function start(entry: Entry, run: Run) {
    if (!entry.managed || entry.expired || entry.setup === "running" || !settings(entry.owner).setup) return;
    entry.setup = "running";
    save();
    void setup(run, entry.root)
      .catch(() => "failed")
      .then((status) => {
        entry.setup = status;
        save();
      });
  }

  // A single Roam server owns the inventory. Serialize mutations per Git directory,
  // not per branch: multiple sessions can claim the same generated name.
  const locks = new Map<string, Promise<void>>();
  async function locked<T>(machine: string, repo: Repo, operation: () => Promise<T>) {
    const key = `${machine}:${repo.common}`;
    const previous = locks.get(key);
    const { promise, resolve } = Promise.withResolvers<void>();
    locks.set(key, promise);
    await previous;
    try {
      return await operation();
    } finally {
      resolve();
      if (locks.get(key) === promise) locks.delete(key);
    }
  }

  async function request(
    scope: Scope,
    { run, home }: Target,
    background: Run,
    input: Request,
    isActive?: (task: string) => Promise<boolean>,
  ) {
    const { action, cwd, task, paths, name } = input;
    const { machine, caller } = scope;
    const worker = caller.kind === "agent";
    if (worker && (caller.session !== task || !["probe", "bind", "list", "inspect", "add", "retry"].includes(action)))
      throw Error("Invalid session operation");
    if (!worker && !["probe", "prepare", "local", "rows", "select", "rename", "remove"].includes(action))
      throw Error("Invalid worktree operation");
    if (!posix.isAbsolute(cwd)) throw Error("Choose an absolute folder");
    const onMachine = (e: Entry) => e.machine === machine;
    const mine = () => entries.filter((e) => onMachine(e) && e.tasks.includes(task));
    const find = (root: string) => entries.find((e) => onMachine(e) && e.root === root && !e.expired);
    let primary = entries.find(
      (e) => onMachine(e) && posix.join(e.root, e.repo.prefix) === cwd && (!e.expired || e.tasks.includes(task)),
    );
    if (action === "probe") {
      if (worker && primary?.managed) return { kind: "git" };
      try {
        const inside = await run(cwd, [
          "sh",
          "-c",
          "if command -v git >/dev/null; then git rev-parse --is-inside-work-tree; fi",
        ]);
        return { kind: inside.trim() === "true" ? "git" : "plain" };
      } catch (error) {
        if (/fatal: not a git repository \(or any (?:of the )?parent/i.test(String(error))) return { kind: "plain" };
        throw error;
      }
    }
    const owner = caller.kind === "person" ? caller.person : (primary?.owner ?? "default");
    const errors: string[] = [];
    async function provision(repo: Repo, previous?: Entry) {
      settings(owner);
      const parent = find(repo.root);
      if (parent?.managed) repo = { ...repo, root: parent.repo.root };
      // Roam persists a conversation's absolute path. Restore it in place, never redirect to the source.
      if (previous) {
        repo = previous.repo;
        await run(home, ["sh", "-c", 'test ! -e "$1" && test ! -L "$1"', "check", previous.root]);
      }
      const checkout = await create(
        run,
        repo,
        home,
        previous ? posix.basename(previous.root) : uuidv7(),
        action === "local",
      );
      const entry: Entry = {
        ...scope,
        ...checkout,
        repo,
        managed: true,
        tasks: previous?.tasks ?? (worker ? [task] : []),
        owner: previous?.owner ?? owner,
        created: Date.now(),
        expired: false,
        setup: "skipped",
      };
      if (previous) entries.splice(entries.indexOf(previous), 1, entry);
      else entries.push(entry);
      save();
      entry.activity = await activity(run, entry.root).catch(() => undefined);
      const suggested = previous?.branch ?? (worker ? mine().find((e) => e.named || e.manual)?.branch : undefined);
      if (previous) entry.recreated = true;
      if (suggested) {
        entry.branch = await rename(run, repo, entry.root, entry.branch, suggested).catch(() => entry.branch);
        entry.named = true;
      }
      save();
      start(entry, background);
      return entry;
    }
    if (!worker) {
      const repo = await repository(run, cwd);
      if (!repo) return { kind: "plain" };
      return locked(machine, repo, async () => {
        if (action === "prepare" || action === "local") {
          try {
            const entry = await provision(repo);
            return { kind: "ready", folder: posix.join(entry.root, repo.prefix), root: entry.root };
          } catch (error) {
            if (error instanceof SourceUnavailable) return { kind: error.kind, message: error.message };
            throw error;
          }
        }
        if (action === "select") {
          const root = paths[0];
          const folder = posix.join(root, repo.prefix);
          const selected = await repository(run, folder);
          if (selected?.common !== repo.common || selected.root !== root || selected.prefix !== repo.prefix)
            throw Error("Selected folder unavailable");
          const label = (await run(root, ["git", "branch", "--show-current"])).trim() || root;
          const entry = find(root);
          if (entry?.managed && (entry.branch !== label || entry.repo.common !== repo.common))
            throw Error("Worktree changed, check its Git status");
          return { kind: "ready", folder, root, label };
        }
        const rows = await list(run, repo);
        if (action === "rows")
          return {
            rows: await Promise.all(
              rows.map(async (row) => {
                const e = find(row.root);
                const busy = e && isActive ? (await Promise.all(e.tasks.map(isActive))).some(Boolean) : false;
                return { ...row, managed: !!e?.managed, busy, time: e?.activity?.time ?? e?.created ?? 0 };
              }),
            ),
          };
        const row = rows.find((r) => r.root === paths[0]);
        if (!row) throw Error("Worktree no longer available");
        const e = find(row.root);
        if (e && (e.repo.common !== repo.common || e.branch !== row.branch))
          throw Error("Worktree changed, check its Git status");
        if (action === "remove") {
          if (e?.setup === "running") throw Error("Wait for setup to finish before removing this worktree");
          if (row.branch !== paths[1] || (row.dirty && name !== "dirty"))
            throw Error("Worktree changed. Reopen the picker and review before removal.");
          await remove(run, repo, row.root, row.branch, !!e?.managed, name === "dirty");
          if (e) e.expired = true;
        } else if (!e?.managed) throw Error("Not a managed worktree");
        else if (action === "rename") {
          e.branch = await rename(run, repo, row.root, row.branch, name);
          e.manual = true;
        }
        save();
        return { label: e?.branch };
      });
    }

    async function currentBase(root: string) {
      const branch = (await run(root, ["git", "branch", "--show-current"])).trim();
      // An explicit Current folder session can start before its first commit.
      const commit = (await run(root, ["git", "rev-parse", "--revs-only", "HEAD"])).trim();
      const trunk =
        commit &&
        (await run(root, ["git", "symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).then(
          (s) => s.trim(),
          () => commit,
        ));
      return { branch, commit, trunk };
    }
    if (action === "bind" && !primary) {
      const repo = await repository(run, cwd);
      if (repo) {
        primary = find(repo.root);
        if (!primary) {
          primary = {
            ...scope,
            repo,
            root: repo.root,
            managed: false,
            tasks: [],
            owner,
            ...(await currentBase(repo.root)),
            created: Date.now(),
            expired: false,
            setup: "skipped",
          };
          entries.push(primary);
        }
      }
    }
    if (primary?.managed && primary.expired && (action === "bind" || action === "list")) {
      const old = primary;
      try {
        primary = await locked(machine, old.repo, async () => find(old.root) ?? (await provision(old.repo, old)));
      } catch (error) {
        errors.push(`Cannot restore expired worktree: ${String(error)}`);
      }
    }
    if (action === "bind" && primary && !primary.expired) {
      const entry = primary;
      await locked(machine, entry.repo, async () => {
        if (!entry.tasks.includes(task)) {
          // Share busy and removal state, but keep each session's original Git base.
          if (!entry.managed && entry.tasks.length) {
            entry.bases ??= {};
            entry.bases[task] = await currentBase(entry.root);
          }
          entry.tasks.push(task);
        }
        const suggested = taskName(name);
        if (entry.managed && !entry.manual && !entry.named && suggested) {
          entry.branch = await rename(run, entry.repo, entry.root, entry.branch, suggested);
          entry.named = true;
        }
        save();
      });
    }
    if (action === "add")
      for (const path of paths) {
        try {
          const base = primary?.repo.root ?? cwd;
          if (!posix.isAbsolute(path) && !/^[\w-][\w.-]*$/.test(path))
            throw Error("Supply an absolute checkout path or sibling name");
          const folder = posix.resolve(posix.dirname(base), path);
          const repo = await repository(run, folder);
          if (!repo || (folder !== repo.root && !posix.isAbsolute(path))) throw Error("Choose an existing checkout");
          await locked(machine, repo, async () => {
            const previous = mine().find((e) => e.repo.common === repo.common);
            if (!previous || (previous.managed && previous.expired)) await provision(repo, previous);
            else if (previous.expired || (await repository(run, previous.root))?.common !== repo.common)
              throw Error("Checkout missing or changed. Confirm before recreating it.");
          });
        } catch (error) {
          errors.push(`${path}: ${String(error)}`);
        }
      }
    if (action === "retry") {
      const entry = mine().find((e) => e.root === paths[0] && !e.expired && e.managed);
      if (entry && ["failed", "interrupted"].includes(entry.setup)) start(entry, background);
      else errors.push("Choose an active worktree with failed or interrupted setup.");
    }
    const repositories = await Promise.all(
      mine().map(async (e) => {
        const folder = posix.join(e.root, e.repo.prefix);
        const base = e.bases?.[task] ?? e;
        const result = {
          machine,
          root: e.root,
          repository: e.repo.root,
          folder,
          branch: base.branch,
          trunk: base.trunk,
          commit: base.commit,
          expired: e.expired,
          recreated: e.recreated,
          setup: e.setup,
        };
        if (e.expired) return result;
        try {
          if (action !== "inspect") return result;
          const actual = await repository(run, e.root);
          if (actual?.common !== e.repo.common || actual.root !== e.root) throw Error("Repository changed");
          const branch = (await run(e.root, ["git", "branch", "--show-current"])).trim();
          if (branch !== base.branch)
            return { ...result, branch, error: `Branch changed from ${base.branch}. Check before shipping.` };
          const status = await run(e.root, ["git", "--no-optional-locks", "status", "--porcelain"]);
          const range = base.trunk
            ? `${base.trunk}..HEAD`
            : (await run(e.root, ["git", "rev-parse", "--revs-only", "HEAD"])).trim();
          const commits = range ? await run(e.root, ["git", "log", "--oneline", range, "--"]) : "";
          return { ...result, status, commits };
        } catch {
          return { ...result, error: "Cannot inspect checkout. Confirm before recreating it." };
        }
      }),
    );
    const needsName = action === "bind" && primary?.managed && !primary.expired && !primary.manual && !primary.named;
    return needsName ? { repositories, errors, needsName } : { repositories, errors };
  }

  async function sweep(connect: (scope: Scope) => Promise<Target>) {
    for (const entry of [...entries]) {
      if (!entry.managed || entry.expired || entry.setup === "running") continue;
      await locked(entry.machine, entry.repo, async () => {
        if (!entries.includes(entry) || entry.expired || entry.setup === "running") return;
        const { run, home } = await connect(entry);
        const parent = (await run(posix.join(home, ".pi-roam/worktrees", entry.repo.key), ["pwd", "-P"])).trimEnd();
        if (posix.dirname(entry.root) !== parent) return;
        try {
          entry.activity = await activity(
            run,
            entry.root,
            entry.activity ?? { time: entry.created, head: entry.commit, changes: "" },
          );
        } catch {
          // A server or SSH disconnect can interrupt expiry after the move.
          await restoreStaged(run, entry.repo, entry.root, entry.branch);
          entry.activity = await activity(run, entry.root);
          save();
          return;
        }
        if (Date.now() - entry.activity.time >= settings(entry.owner).days * day) {
          const changed = await expire(run, entry.repo, entry.root, entry.branch, entry.activity);
          if (changed) entry.activity = changed;
          else entry.expired = true;
        }
        save();
      }).catch(() => {
        /* Offline, revoked or changed checkouts must survive. */
      });
    }
  }
  return { request, sweep, mode, settings };
}
