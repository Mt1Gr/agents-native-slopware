import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function inspector(pi: ExtensionAPI) {
  pi.registerCommand("skill:inspect", {
    description: "Inspect the current session",
    handler: async (_, ctx) => ctx.ui.notify("Inspector opened"),
  });
  pi.registerCommand("skill:uv", {
    description: "Extension sharing a skill name",
    handler: async (_, ctx) => ctx.ui.notify("Extension opened"),
  });
}
