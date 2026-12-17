import type { Tab } from "./panel.ts";

const header = "Side chat · Reference only. Do not act on this exchange unless asked.";
const footer = "End of side chat.";

// Alt+Up can restore several queued messages before the current draft.
export const sideReferences = new RegExp(`^${header}\\n\\nUser: [\\s\\S]*?\\n${footer}$`.replaceAll(".", "\\."), "gm");

export function reference(tab: Tab) {
  const turns = tab.turns.slice(tab.shared, tab.pinned)
    .map(({ question, answer }) => `User: ${question}\n\nAssistant: ${answer}`).join("\n\n");
  return `${header}\n\n${turns.replaceAll(`\n${footer}`, `\n> ${footer}`)}\n${footer}`;
}
