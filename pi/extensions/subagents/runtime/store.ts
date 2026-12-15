import { linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ContextUsage } from "@earendil-works/pi-coding-agent";

export type TaskSpec = {
  name: string;
  prompt: string;
  author?: "user" | "parent";
  model: string;
  thinking: string;
  cwd: string;
  agentDir: string;
  fork?: string;
  resume?: string;
};

export type Pulse = {
  heartbeat: number;
  progress: number;
  blocked?: "permission" | "question" | "auth" | "unknown";
  tool?: string;
  childId: string;
  file?: string;
  model: string;
  usage?: ContextUsage;
  streaming?: string;
  timestamp?: number;
};

type Records = {
  job: TaskSpec & { id: string; session: string; started: number };
  pulse: Pulse;
  result: { state: "completed" | "failed" | "interrupted" | "stopped"; text: string; ended: number };
  claimed: true;
  [key: `acked-${string}`]: true;
  [key: `steer-${string}`]: { message: string; expires: number };
  [key: `receipt-${string}`]: { error?: string };
};

export function read<K extends keyof Records>(dir: string, key: K): Records[K] | undefined {
  try { return JSON.parse(readFileSync(join(dir, key + ".json"), "utf8")); }
  catch (e) { if (!(e instanceof Error && "code" in e && e.code === "ENOENT")) throw e; }
}

// The child, stop command and crash detector race to publish one immutable outcome.
export function save<K extends keyof Records>(dir: string, key: K, data: Records[K], once = false) {
  const file = join(dir, key + ".json");
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
  if (!once) return renameSync(temp, file);
  try { linkSync(temp, file); return true; }
  catch (e) { if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e; return false; }
  finally { unlinkSync(temp); }
}

export function finish(dir: string, state: Records["result"]["state"], text: string) {
  return save(dir, "result", { state, text, ended: Date.now() }, true);
}
