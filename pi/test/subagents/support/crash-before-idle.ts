import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Kill the parent after Pi persists its answer but before the first idle refresh.
export default function crashBeforeIdle(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN) return;
  pi.on("agent_before_settle", () => {
    process.kill(process.pid, "SIGKILL");
  });
}
