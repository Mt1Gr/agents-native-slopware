import type { ExtensionAPI, ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Contribution } from "../../tui/prompt.ts";
import type { Pin } from "../side/prompt.ts";
import type { TasksContribution } from "../subagents/ui/panel.ts";

export function contributions(pi: ExtensionAPI, editor: NonNullable<ReturnType<ExtensionUIContext["getEditorComponent"]>>) {
  const parts: { pins?: Pin[]; tasks?: TasksContribution } = {};
  function listen<K extends keyof typeof parts>(key: K) {
    return pi.events.on(`slopware:${key}`, data => {
      const part = data as Contribution<typeof parts[K]> | undefined;
      if (part) part.editor = editor;
      parts[key] = part?.value;
    });
  }
  const pins = listen("pins");
  const tasks = listen("tasks");
  pi.events.emit("slopware:prompt-ready", undefined);
  return { parts, dispose() { pins(); tasks(); } };
}

export function pinPrefix(pins: Pin[], width: number, theme: Theme) {
  const links: { start: number; end: number; open: () => void }[] = [];
  let indent = 0;
  let prefix = "";
  const room = Math.min(width - 3, Math.max(9, Math.floor(width / 2)));
  for (const [i, { label, open }] of pins.entries()) {
    const end = indent + label.length;
    const more = pins.length - i;
    if (end + 1 + (more > 1 ? `+${more - 1} `.length : 0) > room) {
      const count = indent ? `+${more} ` : `[+${more}] `;
      if (indent + count.length <= room) {
        prefix += theme.fg("dim", count);
        indent += count.length;
      }
      break;
    }
    links.push({ start: indent, end, open });
    prefix += theme.fg("accent", theme.underline(label)) + " ";
    indent = end + 1;
  }
  return { prefix, indent, links };
}
