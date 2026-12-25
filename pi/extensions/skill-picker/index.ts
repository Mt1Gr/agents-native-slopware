import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter } from "@earendil-works/pi-tui";

const command = /^\s*[!/]/;
const mention = /(?<!\S)\$([\w-]+)(?=$|[\s,;:!?)]|\.(?=\s|$))/g;
const inlineCode = /(`+)[\s\S]*?(?:\1|$)/g;

// Keep offsets aligned with the original draft, including unfinished code while typing.
function maskCode(text: string) {
  const blank = (code: string) => " ".repeat(code.length);
  let fence = "";
  const lines = text.split("\n").map(line => {
    const marker = line.trimStart().match(/^(`{3,}|~{3,})/)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && marker === line.trim()) fence = "";
      return blank(line);
    }
    if (!marker) return line;
    fence = marker;
    return blank(line);
  });
  return lines.join("\n").replace(inlineCode, blank);
}

export default function skillPicker(pi: ExtensionAPI) {
  const history = join(getAgentDir(), "skill-picker.log");
  function readCounts() {
    const counts = new Map<string, number>();
    try {
      for (const name of readFileSync(history, "utf8").split("\n")) {
        if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    } catch { /* Missing history starts alphabetically. */ }
    return counts;
  }

  function recordPick(name: string) {
    // One append per selection so parallel Pi sessions can't overwrite each other's picks.
    if (/[\r\n]/.test(name)) return;
    try {
      appendFileSync(history, `${name}\n`, { mode: 0o600 });
    } catch { /* A read-only profile must not prevent completion. */ }
  }

  // Other extensions can contribute skills after session_start.
  const skills = () => new Map(pi.getCommands()
    .filter(item => item.source === "skill")
    .map(item => [item.name.slice("skill:".length), item.description]));

  function suggestSkills(prefix: string) {
    const available = skills();
    const names = [...available.keys()].sort();
    if (prefix === "$") {
      const counts = readCounts();
      names.sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0));
    }
    const items = fuzzyFilter(names, prefix.slice(1), name => name).map(name => ({
      skillName: name, label: `$${name}`, value: `$${name} `, description: available.get(name),
    }));
    return items.length ? { prefix, items } : null;
  }

  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;

    ctx.ui.addAutocompleteProvider(current => ({
      triggerCharacters: [...(current.triggerCharacters ?? []), "$"],
      shouldTriggerFileCompletion: current.shouldTriggerFileCompletion?.bind(current),
      applyCompletion(lines, row, col, item, prefix) {
        const result = current.applyCompletion(lines, row, col, item, prefix);
        if ("skillName" in item && typeof item.skillName === "string") recordPick(item.skillName);
        return result;
      },
      async getSuggestions(lines, row, col, options) {
        const line = lines[row].slice(0, col);
        if (line.includes("$") && !command.test(lines.join("\n"))) {
          const before = [...lines.slice(0, row), line].join("\n");
          const prefix = maskCode(before).match(/(?<!\S)\$[\w-]*\s?$/)?.[0];
          // Close the menu on space instead of starting Pi's empty-path completion.
          if (prefix && !/\s$/.test(prefix)) return suggestSkills(prefix);
          if (prefix && !options.force) return null;
        }

        const result = await current.getSuggestions(lines, row, col, options);
        if (!result || options.force || !/^\s*\/\S*$/.test(line)) return result;
        // Pi lists extension and template commands before skills with the same name.
        const commands = pi.getCommands();
        const hidden = new Set(commands.filter(c => c.source === "skill").map(c => c.name));
        const keep = new Set(commands.filter(c => c.source !== "skill").map(c => c.name));
        const items = result.items.filter(item => !hidden.has(item.value) || keep.delete(item.value));
        return items.length ? { ...result, items } : null;
      },
    }));
  });

  pi.on("input", (event, ctx) => {
    if (ctx.mode !== "tui" || event.source !== "interactive" || !event.text.includes("$") || command.test(event.text)) return;
    const available = skills();
    const prose = maskCode(event.text);
    const selected = new Set<string>();
    const prompt = event.text.replace(mention, (token, name, offset) => {
      if (prose[offset] !== "$" || !available.has(name)) return token;
      selected.add(name);
      return offset === 0 ? "" : name;
    });
    if (!selected.size) return;
    if (selected.size > 1) {
      const draft = event.text.trimEnd();
      ctx.ui.setEditorText([draft, ctx.ui.getEditorText()].filter(Boolean).join("\n\n"));
      ctx.ui.notify(`Choose one skill: $${[...selected].join(" or $")}.`, "warning");
      return { action: "handled" };
    }
    const [name] = selected;
    return { action: "transform", text: `/skill:${name} ${prompt.trim()}`, images: event.images };
  });
}
