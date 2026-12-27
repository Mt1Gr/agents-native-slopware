import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { type ExtensionContext, getAgentDir, parseSessionEntries } from "@earendil-works/pi-coding-agent";
import { client, socketPath, unit } from "./protocol.mjs";

export type Job = {
  key: string;
  revision: number;
  order: number;
  session: string;
  cwd: string;
  file: string;
  tree: string;
  prompt: string;
  at: number;
  zone: string;
  exact: boolean;
  shipping: boolean;
  commit: string | null;
  dependsOnCodeChanges: boolean;
  auto: boolean;
  anchor: string | null;
  status:
    | "scheduled"
    | "due"
    | "waiting"
    | "running"
    | "finished"
    | "review"
    | "cancelled"
    | "dismissed"
    | "dispatched";
  started?: number | null;
  agent?: string;
  everyMinutes?: number;
};

export function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", timeout: 3000 }).trim();
}

function worktree(cwd: string) {
  try {
    return realpathSync(git(cwd, "rev-parse", "--show-toplevel"));
  } catch {
    return cwd;
  } // Outside Git, coordinate by folder.
}

export function identity(ctx: ExtensionContext) {
  const file = ctx.sessionManager.getSessionFile();
  const cwd = realpathSync(ctx.cwd);
  const session = ctx.sessionManager.getSessionId();
  if (!file) return { session, cwd, file: "/dev/null", temporary: true };
  // Pi assigns the path before the first turn creates the session directory.
  let parent = resolve(file);
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  return { session, cwd, file: resolve(realpathSync(parent), relative(parent, file)) };
}

export function transcriptMatches(ctx: ExtensionContext, job: Job) {
  try {
    const saved = parseSessionEntries(readFileSync(job.file, "utf8"));
    const entries = ctx.sessionManager.getEntries();
    return (
      saved[0]?.type === "session" &&
      saved[0].id === job.session &&
      saved.length === entries.length + 1 &&
      entries.every((entry, i) => entry.id === saved[i + 1]?.id)
    );
  } catch {
    return false;
  }
}

export type Capability = "background" | "schedule";
export type Peer = ReturnType<typeof connection>;

export function connection(ctx: ExtensionContext, changed: () => void, disconnected: () => void) {
  const owner = identity(ctx);
  let tree: string;
  let socket: ReturnType<typeof client> | undefined;
  let handshake: Promise<void> | undefined;
  let retry: NodeJS.Timeout | undefined;
  let token = "",
    backoff = 250,
    stopped = false;
  let enabled: Record<Capability, boolean> = { background: false, schedule: false };
  function start() {
    if (stopped || socket) return;
    clearTimeout(retry);
    if (!existsSync(socketPath)) return reconnect();
    tree = worktree(owner.cwd);
    const peer = client(
      socketPath,
      (flags: Record<Capability, boolean>) => {
        // Another Pi session may have enabled or removed a capability.
        if (!token || stopped || peer !== socket) return;
        enabled = flags;
        changed();
      },
      () => {
        if (peer !== socket) return;
        socket = undefined;
        if (token && !stopped) disconnected();
        token = "";
        enabled = { background: false, schedule: false };
        reconnect();
      },
    );
    socket = peer;
    handshake = peer
      .request("hello", { ...owner, tree, profile: getAgentDir() })
      .then(async (value) => {
        const capabilities = await peer.request("capabilities", { token: value });
        if (stopped || peer !== socket) return;
        enabled = capabilities;
        token = value;
        backoff = 250;
        changed();
      })
      .catch(() => {
        peer.close();
      });
  }
  function reconnect() {
    if (stopped || !existsSync(unit)) return;
    retry = setTimeout(start, backoff).unref();
    backoff = Math.min(backoff * 2, 10000);
  }
  start();
  async function request(op: string, data = {}) {
    if (!socket || !token || stopped) throw new Error("Automation service unavailable. Run setup again.");
    return socket.request(op, { ...data, token });
  }
  async function capabilities() {
    const flags = await request("capabilities");
    if (stopped) return;
    enabled = flags;
    changed();
  }
  async function requireEnabled(capability: Capability) {
    if (!token) await handshake;
    if (!token || !enabled[capability])
      throw Error(
        capability === "schedule"
          ? "Schedule is offline. Run /schedules setup first."
          : "Background is offline. Run /background setup first.",
      );
  }
  return {
    owner,
    start,
    request,
    requireEnabled,
    capabilities,
    get tree() {
      return tree;
    },
    get enabled() {
      return enabled;
    },
    async agent(action: string, data = {}) {
      await requireEnabled("background");
      return request("background", { ...data, action, api: 2 });
    },
    sameTree: (expected = tree) => expected === tree && worktree(owner.cwd) === tree,
    get handshake() {
      return handshake;
    },
    get token() {
      return token;
    },
    owns: (j: Pick<Job, "session" | "file" | "cwd">) =>
      j.session === owner.session && j.file === owner.file && j.cwd === owner.cwd,
    async list(focus = false) {
      await requireEnabled("schedule");
      const jobs: Job[] = [];
      for (;;) {
        const page = await request("list", { offset: jobs.length, focus });
        jobs.push(...page.jobs);
        if (!page.more) return { jobs: jobs.sort((a, b) => a.at - b.at || a.order - b.order), unique: page.unique };
      }
    },
    close() {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    },
  };
}
