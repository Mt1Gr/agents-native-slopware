import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { isAbsolute, join } from "node:path";
import { once } from "node:events";
import { openJobs, same, text } from "./jobs.mjs";
import { receive, runtime, send, socketPath, state } from "./protocol.mjs";

export async function serve(dir, path, now = Date.now) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = openSync(join(dir, "lock"), "a", 0o600);
  try {
    // The inherited file description keeps the lock after flock exits.
    execFileSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", lock] });
  } catch (error) {
    closeSync(lock);
    throw new Error("Cannot lock schedule storage. Is another scheduler running?", { cause: error });
  }
  const peers = new Map();
  function changed() {
    for (const [socket, peer] of peers) if (peer.owner) send(socket, { changed: true });
  }
  const jobs = await openJobs(join(dir, "jobs.sqlite"), changed, now);
  let removing;
  const unique = owner => [...peers.values()].filter(p => p.owner?.session === owner.session).length === 1;

  async function request(peer, msg) {
    const { op, session, cwd, file, tree } = msg;
    if (op === "hello" && !peer.owner) {
      if (!text(session, 128) || ![cwd, file, tree].every(p => text(p, 4096) && isAbsolute(p))) throw new Error("Invalid session");
      peer.owner = { session, cwd, file, tree };
      changed();
      return peer.token;
    }
    if (!peer.owner || peer.token !== msg.token) throw new Error("Reconnect to Schedule");
    if (op === "abortUninstall" && removing === peer) {
      removing = undefined;
      changed();
      return;
    }
    if (removing) throw new Error("Schedule is being removed");
    if (op === "list") {
      const snapshot = await jobs.list();
      const all = msg.focus ? snapshot.filter(j => same(j, peer.owner) && ["due", "waiting", "review"].includes(j.status)) : snapshot;
      // Creation order is append-only, so a change of deadline cannot shift a page.
      const offset = msg.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid page");
      const page = all.slice(offset, offset + 12).map(({ fingerprint, task, ...job }) => job);
      return { unique: unique(peer.owner), jobs: page, more: offset + page.length < all.length };
    }
    if (op === "uninstall") {
      await jobs.revoke();
      removing = peer;
      return;
    }
    if (!["cancel", "finish"].includes(op) && !unique(peer.owner)) throw new Error("Close duplicate Pi sessions first");
    const result = await jobs.action(peer.owner, msg, peer.attempts);
    if (result?.attempt) peer.attempts.add(result.attempt);
    if (op === "finish") peer.attempts.delete(msg.attempt);
    changed();
    return result;
  }

  // Order disconnects, cancellation and grant receipts across every connection.
  let queue = Promise.resolve();
  const server = createServer(socket => {
    const peer = { token: randomUUID(), attempts: new Set() };
    peers.set(socket, peer);
    socket.on("error", () => socket.destroy());
    receive(socket, msg => {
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
        if (peer.attempts.size) await jobs.interrupt(peer.attempts);
        changed();
      });
    });
  });
  rmSync(path, { force: true });
  server.listen(path);
  await once(server, "listening");
  // Linux monotonic timers pause during suspend. Recheck wall time after wake.
  const timer = setInterval(jobs.resume, 5000);
  return {
    resume: jobs.resume,
    async close() {
      clearInterval(timer);
      server.close();
      await Promise.all([...peers.keys()].map(socket => { socket.destroy(); return once(socket, "close"); }));
      await queue;
      await jobs.close();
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
