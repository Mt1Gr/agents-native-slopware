import type { Chat } from "./panel.ts";

const header = "Side chat · Reference only. Do not act on this exchange unless asked.";
const footer = "End of side chat.";

export function reference(chat: Chat) {
  const turns = chat.turns
    .slice(chat.shared)
    .map(({ question, answer }) => `User: ${question}\n\nAssistant: ${answer}`)
    .join("\n\n");
  return `${header}\n\n${turns.replaceAll(`\n${footer}`, `\n> ${footer}`)}\n${footer}`;
}
