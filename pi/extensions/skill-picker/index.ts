import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, getAgentDir } from "@earendil-works/pi-coding-agent";
import { type AutocompleteItem, fuzzyFilter } from "@earendil-works/pi-tui";

const command = /^\s*[!/]/;
const mention = /(?<!\S)\$([\w-]+)(?=$|[\s,;:!?)]|\.(?=\s|$))/g;
const inlineCode = /(`+)[\s\S]*?(?:\1|$)/g;

// getCommands() omits built-ins. A built-in and a template sharing a name
// appear twice in native completion, often far apart on a bare slash.
function duplicateNames(items: AutocompleteItem[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { value } of items) {
    if (seen.has(value)) duplicates.add(value);
    seen.add(value);
  }
  return duplicates;
}

// Keep offsets aligned with the original draft, including unfinished code while typing.
function maskCode(text: string) {
  const blank = (code: string) => " ".repeat(code.length);
  let fence = "";
  const lines = text.split("\n").map((line) => {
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
    } catch {
      /* Missing history starts alphabetically. */
    }
    return counts;
  }

  function recordPick(name: string) {
    // One append per selection so parallel Pi sessions can't overwrite each other's picks.
    if (/[\r\n]/.test(name)) return;
    try {
      appendFileSync(history, `${name}\n`, { mode: 0o600 });
    } catch {
      /* A read-only profile must not prevent completion. */
    }
  }

  function suggest(prefix: string, slashItems?: AutocompleteItem[]) {
    const commands = pi.getCommands();
    const reserved = slashItems && duplicateNames(slashItems);
    if (reserved) {
      // Pi intercepts these commands without listing them in slash completion.
      for (const name of ["debug", "arminsayshi", "dementedelves"]) reserved.add(name);
      for (const c of commands) if (c.source !== "prompt") reserved.add(c.name);
    }
    const items = commands
      .flatMap(({ source, name, description }) => {
        const skill = source === "skill";
        if (!skill && (source !== "prompt" || !reserved || reserved.has(name) || !/^\S+$/.test(name))) return [];
        const bare = skill ? name.slice("skill:".length) : name;
        const label = skill ? `$${bare}` : `/${bare}`;
        // Pi highlights the first value matching the typed prefix, regardless of label.
        return [{ label, value: `$${bare} `, description, pickKey: skill ? bare : label }];
      })
      .sort((a, b) => a.label.slice(1).localeCompare(b.label.slice(1)));
    if (prefix === "$") {
      const counts = readCounts();
      items.sort((a, b) => (counts.get(b.pickKey) ?? 0) - (counts.get(a.pickKey) ?? 0));
    }
    const matches = fuzzyFilter(items, prefix.slice(1), (item) => item.label.slice(1));
    return matches.length ? { prefix, items: matches } : null;
  }

  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;

    ctx.ui.addAutocompleteProvider((current) => ({
      triggerCharacters: [...(current.triggerCharacters ?? []), "$"],
      shouldTriggerFileCompletion: current.shouldTriggerFileCompletion?.bind(current),
      applyCompletion(lines, row, col, item, prefix) {
        if (!("pickKey" in item) || typeof item.pickKey !== "string") {
          return current.applyCompletion(lines, row, col, item, prefix);
        }
        const result = current.applyCompletion(lines, row, col, { ...item, value: `${item.label} ` }, prefix);
        recordPick(item.pickKey);
        return result;
      },
      async getSuggestions(lines, row, col, options) {
        const line = lines[row].slice(0, col);
        if (line.includes("$") && !command.test(lines.join("\n"))) {
          const before = [...lines.slice(0, row), line].join("\n");
          const prefix = maskCode(before).match(/(?<!\S)\$[\w.-]*\s?$/)?.[0];
          // Close the menu on space instead of starting Pi's empty-path completion.
          if (prefix && !/\s$/.test(prefix)) {
            if (before !== prefix) return suggest(prefix);
            const slash = await current.getSuggestions(["/"], 0, 1, { signal: options.signal });
            return suggest(prefix, slash?.items ?? []);
          }
          if (prefix && !options.force) return null;
        }

        const result = await current.getSuggestions(lines, row, col, options);
        if (!result || options.force || !/^\s*\/\S*$/.test(line)) return result;
        // Pi lists built-ins, templates, extensions, then skills. Keep a colliding
        // built-in (absent from getCommands) or extension, not the template row.
        const commands = pi.getCommands();
        const templates = new Set(commands.filter((c) => c.source === "prompt").map((c) => c.name));
        const hidden = new Set(commands.filter((c) => c.source === "skill").map((c) => c.name));
        const keep = new Set(commands.filter((c) => c.source === "extension").map((c) => c.name));
        const duplicates = duplicateNames(result.items);
        const items = result.items.filter(({ value }) => {
          if (templates.has(value) && !keep.has(value)) return !hidden.has(value) && duplicates.delete(value);
          if (templates.delete(value)) return false;
          return !hidden.has(value) || keep.delete(value);
        });
        return items.length ? { ...result, items } : null;
      },
    }));
  });

  pi.on("input", (event, ctx) => {
    if (ctx.mode !== "tui" || event.source !== "interactive" || !event.text.includes("$") || command.test(event.text))
      return;
    const available = new Set(
      pi
        .getCommands()
        .filter((c) => c.source === "skill")
        .map((c) => c.name),
    );
    const prose = maskCode(event.text);
    const selected = new Set<string>();
    const prompt = event.text.replace(mention, (token, name, offset) => {
      if (prose[offset] !== "$" || !available.has(`skill:${name}`)) return token;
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
