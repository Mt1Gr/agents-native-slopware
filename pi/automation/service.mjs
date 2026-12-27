import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { isAbsolute, join } from "node:path";
import { once } from "node:events";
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
    throw new Error("Cannot lock schedule storage. Is another scheduler running?", { cause: error });
  }
  const peers = new Map();
  let queue = Promise.resolve(),
    closing = false,
    queued = false;
  let jobs, agents, adapter, same, scheduleRow, removing;
  let enabled = readCapabilities(dir) ?? { schedule: true, background: false };
  function wake() {
    if (closing || queued || !adapter) return;
    queued = true;
    queue = queue
      .then(async () => {
        queued = false;
        if (!closing && !removing) await adapter?.drain();
      })
      .catch((error) => console.error("Dispatch paused:", error.message));
  }
  function changed() {
    for (const [socket, peer] of peers) if (peer.owner) send(socket, { changed: true, enabled });
    wake();
  }
  async function open(flags) {
    if (flags.schedule && !jobs) {
      const schedule = await import("../extensions/schedule/jobs.mjs");
      same = schedule.same;
      jobs = await schedule.openJobs(join(dir, "jobs.sqlite"), changed, now);
      ({ scheduleRow } = await import("./dispatch.mjs"));
    }
    if (flags.background && !agents) {
      const { supervisor } = await import("../extensions/background/supervisor.mjs");
      agents = supervisor(dir, changed, now, runtime);
    }
    if (jobs && agents && !adapter) {
      const { dispatch } = await import("./dispatch.mjs");
      const bridge = dispatch(jobs, agents, now, changed);
      await bridge.recover();
      adapter = bridge;
    }
    agents?.pump();
    await adapter?.drain();
  }
  try {
    await open(enabled);
  } catch (error) {
    await agents?.close();
    await jobs?.close();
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
    if (!peer.owner || peer.token !== msg.token) throw new Error("Reconnect to Schedule");
    if (op === "abortUninstall" && removing === peer) {
      removing = undefined;
      changed();
      return;
    }
    if (removing) throw new Error("Pi service is being removed");
    if (op === "capabilities") return enabled;
    if (op === "enable") {
      const { capability } = msg;
      if (!["schedule", "background", "both"].includes(capability)) throw Error("Unknown capability");
      const flags = {
        schedule: enabled.schedule || capability !== "background",
        background: enabled.background || capability !== "schedule",
      };
      await open(flags);
      writeCapabilities(dir, flags);
      enabled = flags;
      changed();
      return enabled;
    }
    if (op === "uninstall") {
      const { capability } = msg;
      if (!["schedule", "background"].includes(capability) || !enabled[capability])
        throw Error("Update Pi and select an enabled capability");
      if (capability === "schedule" && [...peers.values()].some((p) => p.attempts.size))
        throw Error("Finish active reminders first");
      if (capability === "background") agents.revoke();
      await adapter?.revoke();
      if (capability === "schedule") await jobs.revoke();
      const flags = { ...enabled, [capability]: false };
      if (!flags.background && !flags.schedule) {
        removing = peer;
        return { last: true };
      }
      writeCapabilities(dir, flags);
      enabled = flags;
      adapter = undefined;
      if (!flags.schedule) {
        await jobs.close();
        jobs = undefined;
      }
      if (!flags.background) {
        await agents.close();
        agents = undefined;
      }
      changed();
      return { last: false };
    }
    if (op === "background") {
      if (msg.api !== 2) throw Error("Update Pi and restart the user service");
      if (!enabled.background) throw Error("Run /background setup first");
      if (!adapter && msg.action === "schedule") throw Error("Run /schedules setup first");
      // A cancellation ordered before the timer must not dispatch the job itself.
      if (["start", "follow", "answer", "schedule", "edit", "review", "model", "retry"].includes(msg.action))
        await adapter?.drain();
      return (adapter ?? agents).request(peer, msg, unique(peer.owner));
    }
    if (!enabled.schedule) throw Error("Run /schedules setup first");
    if (op === "list") {
      const snapshot = await jobs.list();
      const all = msg.focus
        ? snapshot.filter((j) => !j.agent && same(j, peer.owner) && ["due", "waiting", "review"].includes(j.status))
        : snapshot;
      // Creation order is append-only, so a change of deadline cannot shift a page.
      const offset = msg.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid page");
      const page = all
        .slice(offset, offset + 12)
        .map(({ fingerprint, task, ...job }) => (job.agent ? scheduleRow(job, agents?.get(job.agent, peer)) : job));
      return {
        unique: unique(peer.owner),
        jobs: page,
        more: offset + page.length < all.length,
        background: enabled.background ? 2 : 0,
      };
    }
    if (peer.temporary) throw Error("Session reminders need a saved Pi session");
    if (!["cancel", "finish"].includes(op) && !unique(peer.owner)) throw new Error("Close duplicate Pi sessions first");
    const result = await jobs.action(peer.owner, msg, peer.attempts);
    if (result?.attempt) peer.attempts.add(result.attempt);
    if (op === "finish") peer.attempts.delete(msg.attempt);
    changed();
    return result;
  }

  // Order disconnects, cancellation and grant receipts across every connection.
  const server = createServer((socket) => {
    const peer = { token: randomUUID(), attempts: new Set() };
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
        if (peer.attempts.size) await jobs?.interrupt(peer.attempts);
        changed();
      });
    });
  });
  rmSync(path, { force: true });
  server.listen(path);
  await once(server, "listening");
  // Linux monotonic timers pause during suspend. Recheck wall time after wake.
  function resume() {
    jobs?.resume();
    wake();
  }
  const timer = setInterval(resume, 5000);
  return {
    resume() {
      resume();
      agents?.pump();
    },
    async close() {
      closing = true;
      clearInterval(timer);
      server.close();
      await Promise.all(
        [...peers.keys()].map((socket) => {
          socket.destroy();
          return once(socket, "close");
        }),
      );
      await queue;
      await agents?.close();
      await jobs?.close();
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
