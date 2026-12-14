import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter } from "@earendil-works/pi-tui";

// Consume code (including an unfinished span while typing) before looking for mentions.
const tokens = /(`+|~{3,})[\s\S]*?(?:\1|$)|(?<!\S)\$([\w-]*)(?=$|[\s,;:!?)]|\.(?=\s|$))/g;
const command = /^\s*[!/]/;

export default function skillPicker(pi: ExtensionAPI) {
  // Other extensions can contribute skills after session_start.
  const skills = () => pi.getCommands()
    .filter(item => item.source === "skill")
    .map(item => ({ name: item.name.slice("skill:".length), description: item.description }));

  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;

    ctx.ui.addAutocompleteProvider(current => ({
      triggerCharacters: [...(current.triggerCharacters ?? []), "$"],
      shouldTriggerFileCompletion: current.shouldTriggerFileCompletion?.bind(current),
      applyCompletion: current.applyCompletion.bind(current),
      async getSuggestions(lines, row, col, options) {
        const line = lines[row].slice(0, col);
        if (/\$[\w-]*\s?$/.test(line) && !command.test(lines.join("\n"))) {
          // Close the menu on space instead of starting Pi's empty-path completion.
          if (!options.force && /\s$/.test(line)) return null;
          const before = [...lines.slice(0, row), line].join("\n");
          const match = [...before.matchAll(tokens)].at(-1);
          if (match?.[2] !== undefined && match.index + match[0].length === before.length) {
            const sorted = skills().sort((a, b) => a.name.localeCompare(b.name));
            const items = fuzzyFilter(sorted, match[2], skill => skill.name).map(({ name, description }) => ({
              label: `$${name}`, value: `$${name} `, description,
            }));
            return items.length ? { prefix: match[0], items } : null;
          }
        }

        const result = await current.getSuggestions(lines, row, col, options);
        if (!result || options.force || !/^\s*\/\S*$/.test(line)) return result;
        const items = result.items.filter(item => !item.value.startsWith("skill:"));
        return items.length ? { ...result, items } : null;
      },
    }));
  });

  pi.on("input", (event, ctx) => {
    if (ctx.mode !== "tui" || event.source !== "interactive" || !event.text.includes("$") || command.test(event.text)) return;
    const names = new Set(skills().map(skill => skill.name));
    const selected = new Set<string>();
    const prompt = event.text.replace(tokens, (token, code, name, offset) => {
      if (code || !names.has(name)) return token;
      selected.add(name);
      return offset === 0 ? "" : name;
    });
    if (!selected.size) return;
    if (selected.size > 1) {
      ctx.ui.setEditorText(event.text);
      ctx.ui.notify(`Choose one skill: $${[...selected].join(" or $")}.`, "warning");
      return { action: "handled" };
    }
    const [name] = selected;
    return { action: "transform", text: `/skill:${name} ${prompt.trim()}`, images: event.images };
  });
}
