import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Simulate an extension preparing a follow-up without a terminal keystroke.
export default function draft(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN) return;
  pi.on("session_start", (_, ctx) => {
    ctx.ui.setTheme("dark");
  });
  pi.on("agent_end", (_, ctx) => ctx.ui.setEditorText("Follow up"));
}
