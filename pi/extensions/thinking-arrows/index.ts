import { clampThinkingLevel, getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function thinkingArrows(pi: ExtensionAPI) {
  for (const [key, step] of [
    ["shift+up", 1],
    ["shift+down", -1],
  ] as const) {
    pi.registerShortcut(key, {
      description: `${step > 0 ? "Increase" : "Decrease"} thinking effort`,
      handler: async ({ model, ui }) => {
        if (!model) return ui.notify("Select a model first.", "info");
        const levels = getSupportedThinkingLevels(model);
        if (levels.length < 2) return ui.notify("This model has no adjustable thinking effort.", "info");

        const current = clampThinkingLevel(model, pi.getThinkingLevel());
        const next = levels[levels.indexOf(current) + step];
        if (!next) {
          ui.notify(`Thinking: ${current} (${step > 0 ? "maximum" : "minimum"})`, "info");
          return;
        }
        pi.setThinkingLevel(next);
        ui.notify(`Thinking: ${pi.getThinkingLevel()}`, "info");
      },
    });
  }
}
