import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerContact } from "./runtime/contact.ts";
import { receiveSteering } from "./runtime/steering.ts";
import { finish, type Pulse, read, save } from "./runtime/store.ts";

export default function bridge(pi: ExtensionAPI) {
  const dir = process.env.PI_TASK_RUN;
  if (!dir) return;
  const job = read(dir, "job");
  if (!job) throw Error("Missing task job in " + dir);
  let timer: NodeJS.Timeout | undefined, inbox: NodeJS.Timeout | undefined, start: NodeJS.Timeout | undefined;
  let last: AssistantMessage | undefined;
  let active = false;
  const pulse: Omit<Pulse, "heartbeat"> = { progress: Date.now(), childId: "", model: job.model };
  let streaming = "",
    timestamp = 0;
  let beat: () => void;

  registerContact(pi, dir, (contact) => {
    pulse.contact = contact;
    pulse.progress = Date.now();
    beat();
  });

  pi.on("session_start", (_, ctx) => {
    beat = () =>
      save(dir, "pulse", { ...pulse, heartbeat: Date.now(), usage: ctx.getContextUsage(), streaming, timestamp });
    if (ctx.model) pulse.model = ctx.model.provider + "/" + ctx.model.id;
    pulse.childId = ctx.sessionManager.getSessionId();
    pulse.file = ctx.sessionManager.getSessionFile();
    beat();
    timer = setInterval(beat, 3000);
    // Never replay a prompt after a child reload or session switch.
    if (!save(dir, "claimed", true, true)) {
      finish(dir, "interrupted", "Child runtime replaced.");
      return;
    }
    // Pi reports dialogs to the terminal even when detached tmux cannot forward them.
    // Relay only the kind, never the dialog text or the child's root status.
    if (ctx.mode === "tui")
      ctx.ui.setWidget("pi-task-status", ({ terminal }) => {
        const original = terminal.setProgramStatus;
        const observe: typeof original = (status) => {
          original.call(terminal, status);
          const blocked = status.state === "blocked" ? (status.kind ?? "unknown") : undefined;
          if (blocked !== pulse.blocked) {
            pulse.blocked = blocked;
            pulse.blockedSince = blocked ? Date.now() : undefined;
            beat();
          }
        };
        terminal.setProgramStatus = observe;
        return {
          render: () => [],
          invalidate() {},
          dispose() {
            if (terminal.setProgramStatus === observe) terminal.setProgramStatus = original;
          },
        };
      });
    start = setTimeout(() => pi.sendUserMessage(job.prompt), 100);
    inbox = setInterval(() => {
      if (!active) return;
      receiveSteering(dir, (message) => pi.sendUserMessage(message, { deliverAs: "steer" }));
    }, 200);
  });
  pi.on("model_select", ({ model }) => {
    pulse.model = model.provider + "/" + model.id;
  });
  pi.on("agent_start", () => {
    active = true;
    pulse.progress = Date.now();
  });
  pi.on("message_update", ({ message, assistantMessageEvent: event }) => {
    pulse.progress = Date.now();
    if (event.type === "text_delta") {
      timestamp = message.timestamp;
      streaming = (streaming + event.delta).slice(-5000);
    }
  });
  pi.on("tool_execution_start", (e) => {
    pulse.tool = e.toolName;
    pulse.progress = Date.now();
    beat();
  });
  pi.on("tool_execution_update", () => {
    pulse.progress = Date.now();
  });
  pi.on("tool_execution_end", () => {
    pulse.tool = undefined;
    pulse.progress = Date.now();
    beat();
  });
  pi.on("message_end", (e) => {
    if (e.message.role === "assistant") {
      last = e.message;
      streaming = "";
    }
  });
  pi.on("agent_settled", (event, ctx) => {
    if (!active) return;
    active = false;
    const failed = event.aborted || !last || ["error", "aborted", "toolUse"].includes(last.stopReason);
    const text = last?.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    beat();
    finish(dir, failed ? "failed" : "completed", last?.errorMessage || text || "No assistant text.");
    ctx.shutdown();
  });
  pi.on("session_shutdown", () => {
    clearTimeout(start);
    clearInterval(timer);
    clearInterval(inbox);
    finish(dir, "interrupted", "Child shut down before settling.");
  });
}
