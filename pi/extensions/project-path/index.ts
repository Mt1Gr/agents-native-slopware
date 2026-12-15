import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, sep } from "node:path";
import { CustomEditor, FooterComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container, replaceControlCharacters, truncateToWidth, visibleWidth, wrapTextWithAnsi, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";

function projectName(cwd: string) {
  // Linked worktrees share the main checkout's Git directory.
  const git = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"],
    { cwd, encoding: "utf8", timeout: 1500 });
  if (git.status !== 0) return cwd === homedir() ? "~" : basename(cwd) || cwd;
  const [common, root] = git.stdout.trimEnd().split(/\r?\n/);
  return basename(basename(common) === ".git" ? dirname(common) : root) || cwd;
}

export default function projectPath(pi: ExtensionAPI) {
  // Wait until all session_start handlers have installed their editors, in either load order.
  pi.on("resources_discover", (_, ctx) => {
    if (ctx.mode !== "tui") return;
    // Inspect the mounted editor without invoking another extension's factory a second time.
    let terminal: TUI | undefined;
    ctx.ui.setWidget("project-path", tui => {
      terminal = tui;
      return new Container();
    });
    ctx.ui.setWidget("project-path", undefined);
    if (terminal?.mode !== "fullscreen") return;
    const omarchy = terminal.children.some(c => c instanceof Container &&
      c.children.some(child => child instanceof CustomEditor && child.constructor.name === "PlaceEditor"));
    if (!omarchy && ctx.ui.getEditorComponent()) return;

    // Pi mounts the footer last. Omarchy already moved the path out of its stats row.
    const dock = terminal.children.at(-1);
    const footer = dock instanceof Container ? dock.children[0] : undefined;
    if (!footer || (!omarchy && !(footer instanceof FooterComponent))) return;

    ctx.ui.setEditorComponent((tui, theme, keys) => {
      const cwd = ctx.sessionManager.getCwd();
      const home = homedir();
      const path = replaceControlCharacters(cwd === home ? "~" : cwd.startsWith(home + sep) ? "~" + cwd.slice(home.length) : cwd);
      const project = replaceControlCharacters(projectName(cwd));
      let expanded = false;
      let branch: () => string;
      // Omarchy reserves 20 columns for Pi's spinner and scroll indicator, plus three for padding.
      const room = (width: number) => omarchy ? Math.max(1, width - 23) : width - 5;
      const fits = (width: number) => visibleWidth(path + branch()) <= room(width);
      ctx.ui.setFooter((_, theme, data) => {
        branch = () => {
          const ref = data.getGitBranch();
          return ref ? ` (${ref})` : "";
        };
        return {
          invalidate() { footer.invalidate(); },
          render(width) {
            const lines = footer.render(width);
            if (tui.mode !== "fullscreen") return lines;
            const stats = omarchy ? lines : lines.slice(1);
            if (expanded && !fits(width)) {
              return [...wrapTextWithAnsi(theme.fg("dim", path), width), ...stats];
            }
            return stats;
          },
        };
      });

      class ProjectEditor extends CustomEditor {
        private start = 3;
        private end = 0;

        protected renderTopBorder(width: number, hidden: number) {
          this.end = 0;
          if (tui.mode !== "fullscreen" || width < 6 || (hidden && !omarchy)) return super.renderTopBorder(width, hidden);
          const name = expanded && fits(width) ? path : project;
          const title = pi.getSessionName();
          const label = ctx.ui.theme.underline(name) + branch();
          const text = truncateToWidth(label + (title ? ` • ${replaceControlCharacters(title)}` : ""), room(width));
          this.start = omarchy ? width - visibleWidth(text) - 2 : 3;
          this.end = this.start + Math.min(visibleWidth(label), visibleWidth(text));
          if (omarchy) return super.renderTopBorder(this.start - 1, hidden) + this.borderColor(` ${text} ─`);
          return this.borderColor("── ") + ctx.ui.theme.fg("dim", text) + this.borderColor(" " + "─".repeat(width - 4 - visibleWidth(text)));
        }

        handleMouse(event: TuiMouseEvent) {
          if (event.type === "click" && event.button === "left" && event.y === 0 && event.x >= this.start && event.x < this.end) {
            expanded = !expanded;
            return { handled: true, render: true };
          }
          return super.handleMouse(event);
        }
      }
      return new ProjectEditor(tui, theme, keys, { embedWorkingStatus: omarchy });
    });
  });
}
