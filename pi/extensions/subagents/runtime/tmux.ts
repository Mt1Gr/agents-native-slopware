import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { finish, save, type TaskSpec } from "./store.ts";

function tmux(...args: string[]) {
  const p = spawnSync("tmux", ["-L", "pi-tasks", "-f", "/dev/null", ...args], { encoding: "utf8", timeout: 2000 });
  if (p.error) throw p.error;
  return p;
}

export function launch(root: string, spec: TaskSpec, bridge: string) {
  const id = randomUUID();
  const dir = join(root, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const session = "task-" + id;
  // Strip the parent pane after tmux merges its cached server environment.
  const args = [
    "env",
    "-u",
    "HERDR_ENV",
    "-u",
    "HERDR_PANE_ID",
    "-u",
    "HERDR_SOCKET_PATH",
    "-u",
    "PI_SUBAGENT_ORCHESTRATOR_TARGET",
    "-u",
    "PI_INTERCOM_STABLE_ID",
    "pi",
    "-e",
    bridge,
    "--name",
    spec.name,
    "--model",
    spec.model,
    "--thinking",
    spec.thinking,
  ];
  if (spec.resume) args.push("--session", spec.resume);
  else {
    args.push("--session-dir", dir);
    if (spec.fork) args.push("--fork", spec.fork);
  }
  save(dir, "job", { ...spec, id, session, started: Date.now() });
  try {
    // Multiple argv elements: tmux execs directly. No shell interpolation of prompts.
    const command = [
      "new-session",
      "-d",
      "-s",
      session,
      "-c",
      spec.cwd,
      "-e",
      "PI_TASK_RUN=" + dir,
      "-e",
      "PI_CODING_AGENT_DIR=" + spec.agentDir,
      ...args,
    ];
    let p = tmux(...command);
    // The last session can close while new-session connects to the exiting server.
    if (p.status !== 0 && p.stderr.trim() === "server exited unexpectedly") p = tmux(...command);
    if (p.status !== 0) throw Error(p.stderr || "tmux startup failed");
  } catch (e) {
    finish(dir, "failed", String(e));
  }
  return id;
}

export function liveSessions() {
  const p = tmux("list-sessions", "-F", "#{session_name}");
  if (p.status !== 0 && !/no server running|No such file or directory/.test(p.stderr))
    throw Error(p.stderr || "Cannot verify tmux status");
  return new Set(p.stdout.trim().split("\n"));
}

export function stop(run: { session: string; dir: string }) {
  // Pi can settle the aborted child before kill-session returns to the parent.
  save(run.dir, "stopping", Date.now());
  try {
    const p = tmux("kill-session", "-t", "=" + run.session);
    if (p.status !== 0) throw Error(p.stderr || "Cannot confirm stop");
    finish(run.dir, "stopped", "Stopped by parent.");
  } finally {
    rmSync(join(run.dir, "stopping.json"), { force: true });
  }
}
