import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { usesProgramStatus } from "../../program-status.ts";

export default function notify(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN) return;
  const mode = process.env.PI_NOTIFY;
  if (mode === "never" || (mode !== "always" && usesProgramStatus())) return;

  let preview = "";
  pi.on("agent_start", () => {
    preview = "";
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    preview =
      message.stopReason === "error"
        ? "Run failed"
        : message.content
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join(" ");
  });
  pi.on("agent_settled", ({ aborted }, ctx) => {
    if (aborted || ctx.mode !== "tui") return;
    // Assistant text must never terminate the OSC or start a new escape sequence.
    const text = preview.replace(/[\p{Cc}\s]+/gu, " ").trim() || "Ready for input";
    const chars = Array.from(text);
    const body = chars.length > 200 ? chars.slice(0, 199).join("") + "…" : text;
    process.stdout.write(`\x1b]777;notify;π;${body}\x07`);
  });
}
