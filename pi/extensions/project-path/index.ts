import { CustomEditor, FooterComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container, visibleWidth, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { restorePromptHistory } from "../../editor-history.ts";
import { projectLabel } from "./label.ts";

export default function projectPath(pi: ExtensionAPI) {
  // Wait until all session_start handlers have installed their editors, in either load order.
  pi.on("resources_discover", async ({ reason }, ctx) => {
    if (ctx.mode !== "tui") return;
    let terminal: TUI | undefined;
    ctx.ui.setWidget("project-path", tui => {
      terminal = tui;
      return new Container();
    });
    ctx.ui.setWidget("project-path", undefined);
    if (!terminal) return;
    const omarchy = terminal.children.some(c => c instanceof Container &&
      c.children.some(child => child instanceof CustomEditor && child.constructor.name === "PlaceEditor"));
    if (omarchy && terminal.mode !== "fullscreen") return;
    if (!omarchy && ctx.ui.getEditorComponent()) return;

    // Pi mounts the footer last. Omarchy already moved the path out of its stats row.
    const dock = terminal.children.at(-1);
    const footer = dock instanceof Container ? dock.children[0] : undefined;
    if (!footer || (!omarchy && !(footer instanceof FooterComponent))) return;

    const project = await projectLabel(pi, ctx);
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      // Omarchy reserves 20 columns for Pi's spinner and scroll indicator, plus three for padding.
      const room = (width: number) => omarchy ? Math.max(1, width - 23) : width - 5;
      ctx.ui.setFooter((_, theme, data) => {
        project.branch = () => data.getGitBranch();
        return {
          invalidate() { footer.invalidate(); },
          render(width) {
            const lines = footer.render(width);
            if (tui.mode !== "fullscreen") return lines;
            const stats = omarchy ? lines : lines.slice(1);
            return [...project.overflow(room(width), width), ...stats];
          },
        };
      });

      class ProjectEditor extends CustomEditor {
        private start = 0;
        private end = 0;
        private paddingRows = 0;

        render(width: number) {
          const lines = super.render(width);
          // Count visual rows after wrapping, excluding borders and autocomplete.
          const rows = this["renderedVisibleLineCount"];
          this.paddingRows = tui.mode === "fullscreen" ? Math.max(0, 3 - rows) : 0;
          if (this.paddingRows) lines.splice(rows + 1, 0, ...Array(this.paddingRows).fill(""));
          return lines;
        }

        protected renderTopBorder(width: number, hidden: number) {
          this.end = 0;
          if (tui.mode !== "fullscreen" || width < 6 || (hidden && !omarchy)) return super.renderTopBorder(width, hidden);
          const { text, clickWidth } = project.render(room(width));
          this.start = width - visibleWidth(text) - 2;
          this.end = this.start + clickWidth;
          const prefix = super.renderTopBorder(this.start - 1, hidden);
          if (omarchy) return prefix + this.borderColor(` ${text} ─`);
          return prefix + this.borderColor(" ") + ctx.ui.theme.fg("dim", text) + this.borderColor(" ─");
        }

        handleMouse(event: TuiMouseEvent) {
          if (event.type === "click" && event.button === "left" && event.y === 0 && event.x >= this.start && event.x < this.end) {
            project.toggle();
            return { handled: true, render: true };
          }
          // Translate the bottom border and autocomplete back to Pi's coordinates.
          if (this.paddingRows && event.y > this["renderedVisibleLineCount"]) {
            return super.handleMouse({ ...event, y: Math.max(4, event.y) - this.paddingRows });
          }
          return super.handleMouse(event);
        }
      }
      const editor = new ProjectEditor(tui, theme, keys, { embedWorkingStatus: omarchy });
      if (reason === "reload") restorePromptHistory(editor, ctx);
      return editor;
    });
  });
}
