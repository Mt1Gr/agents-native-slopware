import type { Run } from "./runs.ts";
import { read } from "./store.ts";

export function taskStatus() {
  let previous = new Map<string, string>();
  return (runs: Run[]) => {
    const current = new Map<string, string>();
    for (const { id, dir, name, result, pulse, attention } of runs) {
      if (result && (result.state === "stopped" || read(dir, "acked-done"))) continue;
      // OSC 7501 allows 32 bytes per path segment. Never interpolate unchecked job data.
      const key = id.replaceAll("-", "");
      if (!/^[a-f0-9]{32}$/.test(key)) continue;
      const blocked = !result && pulse?.blocked;
      const state = result ? (result.state === "completed" ? "done" : "error") : blocked ? "blocked" : "working";
      const title = Buffer.from(name.replace(/\p{Cc}/gu, " ").slice(0, 48)).toString("base64");
      let record = `state=${state}:id=pi-tasks/${key}:app=pi:title=${title}`;
      if (blocked && ["permission", "auth", "question"].includes(blocked)) record += `:kind=${blocked}`;
      if (attention) record += `:msg=${Buffer.from(attention).toString("base64")}`;
      current.set(key, record);
      if (previous.get(key) !== record) process.stdout.write(`\x1b]7501;${record}\x1b\\`);
    }
    for (const key of previous.keys()) {
      if (!current.has(key)) process.stdout.write(`\x1b]7501;state=clear:id=pi-tasks/${key}\x1b\\`);
    }
    previous = current;
  };
}
