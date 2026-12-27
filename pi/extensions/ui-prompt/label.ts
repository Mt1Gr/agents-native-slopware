import { homedir } from "node:os";
import { sep } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { checkout } from "../../checkout.ts";

export async function projectLabel(pi: ExtensionAPI, ctx: ExtensionContext) {
  const cwd = ctx.sessionManager.getCwd();
  const project = replaceControlCharacters((await checkout(cwd)).project);
  const home = homedir();
  const path = replaceControlCharacters(
    cwd === home ? "~" : cwd.startsWith(home + sep) ? "~" + cwd.slice(home.length) : cwd,
  );
  let expanded = false;
  const label = {
    branch: (): string | null => null,
    toggle() {
      expanded = !expanded;
    },
    render(room: number) {
      const name = expanded && fits(room) ? path : project;
      const title = pi.getSessionName();
      const link = ctx.ui.theme.underline(name) + branch();
      const text = truncateToWidth(link + (title ? ` • ${replaceControlCharacters(title)}` : ""), room);
      return { text, clickWidth: Math.min(visibleWidth(link), visibleWidth(text)) };
    },
    overflow(room: number, width: number) {
      return expanded && !fits(room) ? wrapTextWithAnsi(ctx.ui.theme.fg("dim", path), width) : [];
    },
  };
  function branch() {
    const ref = label.branch();
    return ref ? ` (${ref})` : "";
  }
  const fits = (room: number) => visibleWidth(path + branch()) <= room;
  return label;
}
