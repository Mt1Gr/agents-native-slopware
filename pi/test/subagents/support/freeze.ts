// Fault injection only. Stop the *child's* event loop during a tool call.
// SIGSTOP isn't reliable here: tmux can continue a stopped pane process.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function freeze(pi: ExtensionAPI) {
  if (!process.env.PI_TASK_RUN) return;
  pi.on("tool_execution_start", () => {
    const gate = join(process.cwd(), "release");
    const until = Date.now() + 50_000;
    const wait = new Int32Array(new SharedArrayBuffer(4));
    writeFileSync("blocked", String(process.pid));
    while (!existsSync(gate) && Date.now() < until) Atomics.wait(wait, 0, 0, 100);
  });
}
