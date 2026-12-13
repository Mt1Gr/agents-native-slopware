import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { read, save, finish } from "./tasks.mjs";

export default function bridge(pi: ExtensionAPI) {
  const dir = process.env.PI_TASK_RUN;
  if (!dir) return;
  const job = read(dir, "job");
  let timer, start, last, active = false;
  const pulse = { progress: Date.now(), tool: undefined, childId: "", file: "" };
  const beat = () => save(dir, "pulse", { ...pulse, heartbeat: Date.now() });

  pi.on("session_start", (_, ctx) => {
    pulse.childId = ctx.sessionManager.getSessionId();
    pulse.file = ctx.sessionManager.getSessionFile();
    beat();
    timer = setInterval(beat, 3000);
    // Never replay a prompt after a child reload or session switch.
    if (!save(dir, "claimed", true, true)) {
      finish(dir, "interrupted", "Child runtime replaced.");
      return;
    }
    start = setTimeout(() => pi.sendUserMessage(job.prompt), 100);
  });
  pi.on("agent_start", () => { active = true; pulse.progress = Date.now(); });
  pi.on("message_update", () => { pulse.progress = Date.now(); });
  pi.on("tool_execution_start", e => { pulse.tool = e.toolName; pulse.progress = Date.now(); beat(); });
  pi.on("tool_execution_update", () => { pulse.progress = Date.now(); });
  pi.on("tool_execution_end", () => { pulse.tool = undefined; pulse.progress = Date.now(); beat(); });
  pi.on("message_end", e => {
    if (e.message.role === "assistant") last = e.message;
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!active) return;
    active = false;
    const failed = event.aborted || !last || ["error", "aborted", "toolUse"].includes(last.stopReason);
    const text = last?.content.filter(c => c.type === "text").map(c => c.text).join("\n");
    beat();
    finish(dir, failed ? "failed" : "completed", last?.errorMessage || text || "No assistant text.");
    ctx.shutdown();
  });
  pi.on("session_shutdown", () => {
    clearTimeout(start);
    clearInterval(timer);
    finish(dir, "interrupted", "Child shut down before settling.");
  });
}
