import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function policy(pi: ExtensionAPI) {
  pi.on("tool_call", (event) => {
    if (event.toolName === "write") return { block: true, reason: "Writes disabled by policy" };
  });
  pi.on("session_shutdown", async (_, ctx) => {
    if (ctx.mode !== "print") return;
    await wait(300);
    await appendFile(join(ctx.cwd, "shutdown.txt"), "closed");
  });
}
