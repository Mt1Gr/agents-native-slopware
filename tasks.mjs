import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

export function read(dir, key) {
  try { return JSON.parse(readFileSync(join(dir, key + ".json"), "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; }
}

// The child, stop command and crash detector race to publish one immutable outcome.
export function save(dir, key, data, once = false) {
  const file = join(dir, key + ".json");
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
  if (!once) return renameSync(temp, file);
  try { linkSync(temp, file); return true; }
  catch (e) { if (e.code !== "EEXIST") throw e; return false; }
  finally { unlinkSync(temp); }
}

// Private, per-run mailbox for human steering. The bridge and timeout race
// to unlink the request: only the winner can deliver or cancel the message.
function claim(dir, key) {
  try { unlinkSync(join(dir, key + ".json")); return true; }
  catch (e) { if (e.code !== "ENOENT") throw e; return false; }
}

export async function steer(dir, message) {
  const id = randomUUID();
  const key = "steer-" + id;
  const receipt = "receipt-" + id;
  const expires = Date.now() + 5000;
  if (read(dir, "result")) throw Error("Task ended. Wait for the saved view to resume.");
  save(dir, key, { message, expires });
  for (;;) {
    const ack = read(dir, receipt);
    if (ack) {
      claim(dir, receipt);
      if (ack.error) throw Error(ack.error);
      return;
    }
    if (Date.now() >= expires || read(dir, "result")) {
      if (claim(dir, key)) throw Error("Not sent: child ended or is not responding.");
      // The child claimed the message just before the deadline.
      await sleep(100);
      if (!read(dir, receipt)) throw Error("Delivery unknown. Check the session before retrying.");
    }
    await sleep(50);
  }
}

export function receiveSteering(dir, send) {
  for (const file of readdirSync(dir)) {
    if (!/^steer-[a-f0-9-]{36}\.json$/.test(file)) continue;
    const key = file.slice(0, -5);
    const request = read(dir, key);
    if (!request || !claim(dir, key)) continue;
    let error;
    try {
      if (Date.now() >= request.expires) throw Error("Not sent: message expired.");
      send(request.message);
    } catch (e) { error = String(e); }
    save(dir, "receipt-" + key.slice(6), { error });
  }
}

export function finish(dir, state, text) {
  return save(dir, "result", { state, text, ended: Date.now() }, true);
}

function tmux(...args) {
  const p = spawnSync("tmux", ["-L", "pi-tasks", "-f", "/dev/null", ...args],
    { encoding: "utf8", timeout: 2000 });
  if (p.error) throw p.error;
  return p;
}

export function launch(root, spec, bridge) {
  const id = randomUUID();
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const session = "task-" + id;
  const args = ["pi", "-e", bridge, "--name", spec.name,
    "--model", spec.model, "--thinking", spec.thinking];
  if (spec.resume) args.push("--session", spec.resume);
  else {
    args.push("--session-dir", dir);
    if (spec.fork) args.push("--fork", spec.fork);
  }
  save(dir, "job", { ...spec, id, session, started: Date.now() });
  try {
    // Multiple argv elements: tmux execs directly. No shell interpolation of prompts.
    const p = tmux("new-session", "-d", "-s", session, "-c", spec.cwd,
      "-e", "PI_TASK_RUN=" + dir, "-e", "PI_CODING_AGENT_DIR=" + spec.agentDir, ...args);
    if (p.status !== 0) throw Error(p.stderr || "tmux startup failed");
  } catch (e) { finish(dir, "failed", String(e)); }
  return id;
}

export function stop(run) {
  const p = tmux("kill-session", "-t", "=" + run.session);
  if (p.status !== 0) throw Error(p.stderr || "Cannot confirm stop");
  finish(run.dir, "stopped", "Stopped by parent.");
}

export function inventory(root, live, now = Date.now()) {
  if (!existsSync(root)) return [];
  let sessions = live;
  const runs = [];
  for (const id of readdirSync(root)) {
    if (!/^[a-f0-9-]{36}$/.test(id)) continue;
    const dir = join(root, id);
    const job = read(dir, "job");
    if (!job) continue;
    const pulse = read(dir, "pulse");
    let result = read(dir, "result");
    let attention;
    if (!result) {
      if (!sessions) {
        const p = tmux("list-sessions", "-F", "#{session_name}");
        if (p.status !== 0 && !/no server running|No such file or directory/.test(p.stderr))
          throw Error(p.stderr || "Cannot verify tmux status");
        sessions = new Set(p.stdout.trim().split("\n"));
      }
      if (!sessions.has(job.session) && now - job.started > 5000) {
        finish(dir, "interrupted", "tmux session disappeared without a result. Inspect partial changes before resuming.");
        result = read(dir, "result");
      } else if (now - (pulse?.heartbeat ?? job.started) > 30_000) {
        attention = "missing heartbeat";
      } else if (now - pulse?.progress > 180_000) {
        attention = "no progress for 3 minutes";
      }
    }
    runs.push({ ...job, dir, pulse, result, attention });
  }
  return runs.sort((a,b) => a.started - b.started);
}

export function summary(run) {
  const { id, name, model, session, pulse, result, attention } = run;
  return { id, name, model: pulse?.model ?? model, session, childId: pulse?.childId,
    state: result?.state ?? (pulse ? "running" : "starting"),
    tool: pulse?.tool, attention, text: result?.text?.slice(-6000) };
}

// Send only after the parent settles. A successful send is not an acknowledgement:
// verify that the notice actually entered a model turn before retiring it.
export function pending(runs, branch) {
  const seen = new Set();
  let answered = false;
  for (let i = branch.length - 1; i >= 0; --i) {
    const e = branch[i];
    // Pi also persists a provider error as an assistant message. That isn't
    // a response. An explicit abort, however, must not restart a cancelled turn.
    if (e.type === "message" && e.message.role === "assistant" &&
        e.message.stopReason !== "error") answered = true;
    if (answered && e.type === "custom_message" && e.customType === "pi-tasks")
      for (const key of e.details.keys) seen.add(key);
  }
  const notices = [];
  for (const run of runs) {
    const kind = run.result ? "done" : run.attention;
    if (!kind || read(run.dir, "acked-" + kind)) continue;
    const key = run.id + ":" + kind;
    if (seen.has(key)) save(run.dir, "acked-" + kind, true);
    else notices.push({ key, item: summary(run) });
  }
  return notices;
}
