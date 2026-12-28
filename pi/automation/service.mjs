import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, mkdirSync, openSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { isAbsolute, join } from "node:path";
import { readCapabilities, writeCapabilities } from "./capabilities.mjs";
import { receive, runtime, send, socketPath, state, text } from "./protocol.mjs";

export async function serve(dir, path, now = Date.now, runtime) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = openSync(join(dir, "lock"), "a", 0o600);
  try {
    // The inherited file description keeps the lock after flock exits.
    execFileSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", lock] });
  } catch (error) {
    closeSync(lock);
    throw new Error("Cannot lock background storage. Is another service running?", { cause: error });
  }
  const peers = new Map();
  let queue = Promise.resolve();
  let agents, removing;
  const enabled = { background: readCapabilities(dir)?.background ?? false, schedule: false };
  function changed() {
    for (const [socket, peer] of peers) if (peer.owner) send(socket, { changed: true, enabled });
  }
  async function open() {
    if (agents) return;
    const { supervisor } = await import("../extensions/background/supervisor.mjs");
    agents = supervisor(dir, changed, now, runtime);
    agents.pump();
  }
  try {
    if (enabled.background) await open();
  } catch (error) {
    await agents?.close();
    closeSync(lock);
    throw error;
  }
  const unique = (owner) => [...peers.values()].filter((p) => p.owner?.session === owner.session).length === 1;

  async function request(peer, msg) {
    const { op, session, cwd, file, tree } = msg;
    if (op === "hello" && !peer.owner) {
      if (!text(session, 128) || ![cwd, file, tree].every((p) => text(p, 4096) && isAbsolute(p)))
        throw new Error("Invalid session");
      peer.owner = { session, cwd, file, tree };
      peer.profile = msg.profile;
      peer.temporary = msg.temporary;
      changed();
      return peer.token;
    }
    if (!peer.owner || peer.token !== msg.token) throw new Error("Reconnect to Background");
    if (op === "abortUninstall" && removing === peer) {
      removing = undefined;
      changed();
      return;
    }
    if (removing) throw new Error("Pi service is being removed");
    if (op === "capabilities") return enabled;
    if (op === "enable") {
      if (msg.capability !== "background") throw Error("Unknown capability");
      await open();
      writeCapabilities(dir, { schedule: false, background: true });
      enabled.background = true;
      changed();
      return enabled;
    }
    if (op === "uninstall") {
      if (msg.capability !== "background" || !enabled.background) throw Error("Background is disabled");
      agents.revoke();
      removing = peer;
      return { last: true };
    }
    if (op === "background") {
      if (msg.api !== 2) throw Error("Update Pi and restart the user service");
      if (!enabled.background) throw Error("Run /background setup first");
      return agents.request(peer, msg, unique(peer.owner));
    }
    throw Error("Unknown operation");
  }

  const server = createServer((socket) => {
    const peer = { token: randomUUID() };
    peers.set(socket, peer);
    socket.on("error", () => socket.destroy());
    receive(socket, (msg) => {
      queue = queue.then(async () => {
        if (socket.destroyed) return;
        try {
          send(socket, { id: msg.id, result: await request(peer, msg) });
        } catch (error) {
          send(socket, { id: msg.id, error: error.message });
        }
      });
    });
    socket.on("close", () => {
      queue = queue.then(async () => {
        peers.delete(socket);
        if (removing === peer) removing = undefined;
        changed();
      });
    });
  });
  rmSync(path, { force: true });
  server.listen(path);
  await once(server, "listening");
  return {
    async close() {
      server.close();
      await Promise.all(
        [...peers.keys()].map((socket) => {
          socket.destroy();
          return once(socket, "close");
        }),
      );
      await queue;
      await agents?.close();
      closeSync(lock);
    },
  };
}

if (process.argv[1] === import.meta.filename) {
  process.umask(0o077);
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  const service = await serve(state, socketPath);
  process.once("SIGTERM", () => service.close());
}
