import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { parseSessionEntries, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { client, socketPath, unit } from "./protocol.mjs";

export type Job = {
  key: string; revision: number; order: number; session: string; cwd: string; file: string; tree: string;
  prompt: string; at: number; zone: string; exact: boolean; shipping: boolean; commit: string | null;
  dependsOnCodeChanges: boolean; auto: boolean; anchor: string | null;
  status: "scheduled" | "due" | "waiting" | "running" | "finished" | "review" | "cancelled" | "dismissed";
  started?: number;
};

export function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", timeout: 3000 }).trim();
}

function worktree(cwd: string) {
  try { return realpathSync(git(cwd, "rev-parse", "--show-toplevel")); }
  catch { return cwd; } // Outside Git, coordinate by folder.
}

export function identity(ctx: ExtensionContext) {
  const file = ctx.sessionManager.getSessionFile();
  if (!file) throw new Error("Schedule needs a saved Pi session.");
  const cwd = realpathSync(ctx.cwd);
  const session = ctx.sessionManager.getSessionId();
  // Pi assigns the path before the first turn creates the session directory.
  let parent = resolve(file);
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  return { session, cwd, file: resolve(realpathSync(parent), relative(parent, file)) };
}

export function transcriptMatches(ctx: ExtensionContext, job: Job) {
  try {
    const saved = parseSessionEntries(readFileSync(job.file, "utf8"));
    const entries = ctx.sessionManager.getEntries();
    return saved[0]?.type === "session" && saved[0].id === job.session && saved.length === entries.length + 1 &&
      entries.every((entry, i) => entry.id === saved[i + 1]?.id);
  } catch {
    return false;
  }
}

export function connection(ctx: ExtensionContext, changed: () => void, disconnected: () => void) {
  const owner = identity(ctx);
  let tree: string;
  let socket: ReturnType<typeof client> | undefined;
  let handshake: Promise<void> | undefined;
  let retry: NodeJS.Timeout | undefined;
  let token = "", backoff = 250, stopped = false;
  function start() {
    if (stopped || socket) return;
    clearTimeout(retry);
    if (!existsSync(socketPath)) return reconnect();
    tree = worktree(owner.cwd);
    const peer = socket = client(socketPath, () => { if (token) changed(); }, () => {
      if (peer !== socket) return;
      socket = undefined;
      if (token) disconnected();
      token = "";
      reconnect();
    });
    handshake = peer.request("hello", { ...owner, tree }).then((value: string) => {
      if (stopped) return;
      token = value;
      backoff = 250;
      changed();
    }).catch(() => { peer.close(); });
  }
  function reconnect() {
    if (stopped || !existsSync(unit)) return;
    retry = setTimeout(start, backoff).unref();
    backoff = Math.min(backoff * 2, 10000);
  }
  start();
  async function request(op: string, data = {}) {
    if (!socket || !token || stopped) throw new Error("Schedule unavailable. Run /schedules setup, then check /schedules.");
    return socket.request(op, { ...data, token });
  }
  return {
    owner, start, request,
    sameTree: (expected = tree) => expected === tree && worktree(owner.cwd) === tree,
    get handshake() { return handshake; },
    get token() { return token; },
    owns: (j: Pick<Job, "session" | "file" | "cwd">) => j.session === owner.session && j.file === owner.file && j.cwd === owner.cwd,
    async list(focus = false) {
      if (!token) await handshake;
      const jobs: Job[] = [];
      for (;;) {
        const page = await request("list", { offset: jobs.length, focus });
        jobs.push(...page.jobs);
        if (!page.more) return { jobs: jobs.sort((a, b) => a.at - b.at || a.order - b.order), unique: page.unique };
      }
    },
    close() { stopped = true; clearTimeout(retry); socket?.close(); },
  };
}
