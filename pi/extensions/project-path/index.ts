import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, sep } from "node:path";
import { CustomEditor, FooterComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container, replaceControlCharacters, truncateToWidth, visibleWidth, wrapTextWithAnsi, type TuiMouseEvent } from "@earendil-works/pi-tui";

function projectName(cwd: string) {
  // Linked worktrees share the main checkout's Git directory.
  const git = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"],
    { cwd, encoding: "utf8", timeout: 1500 });
  if (git.status !== 0) return cwd === homedir() ? "~" : basename(cwd) || cwd;
  const [common, root] = git.stdout.trimEnd().split(/\r?\n/);
  return basename(basename(common) === ".git" ? dirname(common) : root) || cwd;
}

export default function projectPath(pi: ExtensionAPI) {
  pi.on("session_start", (_, ctx) => {
    if (!ctx.hasUI || ctx.ui.getEditorComponent()) return;
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      // Reuse Pi's stats and extension statuses, replacing only its first footer row.
      const footer = tui.children.flatMap(c => c instanceof Container ? c.children : []).find(c => c instanceof FooterComponent);
      if (!footer || tui.mode !== "fullscreen") return new CustomEditor(tui, theme, keys, { embedWorkingStatus: true });

      const cwd = ctx.sessionManager.getCwd();
      const home = homedir();
      const path = replaceControlCharacters(cwd === home ? "~" : cwd.startsWith(home + sep) ? "~" + cwd.slice(home.length) : cwd);
      const project = replaceControlCharacters(projectName(cwd));
      let expanded = false;
      let branch: () => string;
      const fits = (width: number) => visibleWidth(path + branch()) <= width - 5;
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
            if (expanded && !fits(width)) {
              return [...wrapTextWithAnsi(theme.fg("dim", path), width), ...lines.slice(1)];
            }
            return lines.slice(1);
          },
        };
      });

      class ProjectEditor extends CustomEditor {
        private end = 0;

        protected renderTopBorder(width: number, hidden: number) {
          this.end = 0;
          if (tui.mode !== "fullscreen" || width < 6 || hidden) return super.renderTopBorder(width, hidden);
          const name = expanded && fits(width) ? path : project;
          const title = pi.getSessionName();
          const label = ctx.ui.theme.underline(name) + branch();
          const text = truncateToWidth(label + (title ? ` • ${replaceControlCharacters(title)}` : ""), width - 5);
          this.end = 3 + Math.min(visibleWidth(label), visibleWidth(text));
          return this.borderColor("── ") + ctx.ui.theme.fg("dim", text) + this.borderColor(" " + "─".repeat(width - 4 - visibleWidth(text)));
        }

        handleMouse(event: TuiMouseEvent) {
          if (event.type === "click" && event.button === "left" && event.y === 0 && event.x >= 3 && event.x < this.end) {
            expanded = !expanded;
            return { handled: true, render: true };
          }
          return super.handleMouse(event);
        }
      }
      return new ProjectEditor(tui, theme, keys);
    });
  });
}
