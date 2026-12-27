import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function approval(pi: ExtensionAPI) {
  if (process.env.PI_TASK_RUN)
    pi.on("tool_call", async (_, ctx) => {
      if (!(await ctx.ui.confirm("Private question", "Test only"))) return { block: true, reason: "Declined" };
    });
}
