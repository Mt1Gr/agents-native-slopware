import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { client, socketPath, unit } from "./protocol.mjs";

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

function identity(ctx: ExtensionContext) {
  const file = ctx.sessionManager.getSessionFile();
  const cwd = realpathSync(ctx.cwd);
  const session = ctx.sessionManager.getSessionId();
  if (!file) return { session, cwd, file: "/dev/null", temporary: true };
  // Pi assigns the path before the first turn creates the session directory.
  let parent = resolve(file);
  while (!existsSync(parent) && parent !== dirname(parent)) parent = dirname(parent);
  return { session, cwd, file: resolve(realpathSync(parent), relative(parent, file)) };
}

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
  let enabled: { background: boolean } = { background: false };
  function start() {
    if (stopped || socket) return;
    clearTimeout(retry);
    if (!existsSync(socketPath)) return reconnect();
    tree = worktree(owner.cwd);
    const peer = client(
      socketPath,
      (flags: { background: boolean }) => {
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
        enabled = { background: false };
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
  async function requireEnabled() {
    if (!token) await handshake;
    if (!token || !enabled.background) throw Error("Background is offline. Run /background setup first.");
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
      await requireEnabled();
      return request("background", { ...data, action, api: 2 });
    },
    sameTree: (expected = tree) => expected === tree && worktree(owner.cwd) === tree,
    get token() {
      return token;
    },
    close() {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    },
  };
}
