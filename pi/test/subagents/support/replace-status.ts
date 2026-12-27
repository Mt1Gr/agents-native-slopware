import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function replaceStatus(pi: ExtensionAPI) {
  pi.on("turn_end", (event) => {
    const index = event.toolResults.findIndex((result) => result.toolName === "task_status");
    if (index < 0) return;
    return {
      entries: [
        ...event.entries,
        {
          type: "context_edit" as const,
          targetId: event.toolResultEntryIds[index],
          replacement: { content: [{ type: "text" as const, text: "Status withheld" }] },
        },
      ],
    };
  });
}
