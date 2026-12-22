import { CustomEditor, FooterComponent, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Container, CURSOR_MARKER, renderFakeCursor, visibleWidth, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { restorePromptHistory } from "../../editor-history.ts";
import { projectLabel } from "./label.ts";
import { contributions, pinPrefix } from "./contributions.ts";
import { followUps } from "./queue.ts";

const [cursorStart, cursorEnd] = renderFakeCursor("\0").split("\0");

export default function uiPrompt(pi: ExtensionAPI) {
  let disconnect: (() => void) | undefined;
  let editing: Promise<void> | undefined;
  let queue: ReturnType<typeof followUps>;
  // Pi polls steering before follow-ups, even after a response without tools.
  pi.on("turn_end", async ({ toolResults }) => {
    if (editing && !toolResults.length && queue?.followUpNext()) await editing;
  });
  pi.on("session_shutdown", () => disconnect?.());
  // Wait until all session_start handlers have installed their editors, in either load order.
  pi.on("resources_discover", async ({ reason }, ctx) => {
    if (ctx.mode !== "tui") return;
    let terminal: TUI | undefined;
    ctx.ui.setWidget("ui-prompt", tui => {
      terminal = tui;
      return new Container();
    });
    ctx.ui.setWidget("ui-prompt", undefined);
    if (!terminal) return;
    const omarchy = terminal.children.some(c => c instanceof Container &&
      c.children.some(child => child instanceof CustomEditor && child.constructor.name === "PlaceEditor"));
    if (omarchy && terminal.mode !== "fullscreen") return;
    if (!omarchy && ctx.ui.getEditorComponent()) return;

    // Pi mounts the footer last. Omarchy already moved the path out of its stats row.
    const dock = terminal.children.at(-1);
    if (!(dock instanceof Container)) return;
    const footer = dock.children[0];
    if (!footer || (!omarchy && !(footer instanceof FooterComponent))) return;

    const project = await projectLabel(pi, ctx);
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      // A composing extension can mount this editor through its own factory.
      const factory = ctx.ui.getEditorComponent()!;
      disconnect?.();
      const { parts, dispose } = contributions(pi, factory);
      // Omarchy reserves 20 columns for Pi's spinner and scroll indicator, plus three for padding.
      const room = (width: number) => omarchy ? Math.max(1, width - 23) : width - 5;
      // Only Pi's built-in footer exposes the session. Restore it synchronously
      // before wrapping Omarchy's original rows, without rendering it onscreen.
      if (omarchy) ctx.ui.setFooter(undefined);
      const nativeFooter = omarchy ? dock.children[0] : footer;
      ctx.ui.setFooter((_, theme, data) => {
        project.branch = () => data.getGitBranch();
        return {
          invalidate() { footer.invalidate(); },
          render(width) {
            const lines = footer.render(width);
            if (tui.mode !== "fullscreen" || ctx.ui.getEditorComponent() !== factory) return lines;
            const stats = omarchy ? lines : lines.slice(1);
            return [...project.overflow(room(width), width), ...stats];
          },
        };
      });

      class ProjectEditor extends CustomEditor {
        private start = 0;
        private end = 0;
        private paddingRows = 0;
        private pins = pinPrefix([], 0, ctx.ui.theme);

        handleInput(data: string) {
          if (queue && keys.matches(data, "app.message.dequeue")) {
            const edit = queue.edit();
            if (edit) {
              editing = edit.catch(error => ctx.ui.notify(String(error), "error"))
                .finally(() => { editing = undefined; });
              return;
            }
          }
          super.handleInput(data);
        }

        render(width: number) {
          this.pins = pinPrefix(parts.pins ?? [], width, ctx.ui.theme);
          const { prefix, indent } = this.pins;
          // Pi wraps the draft and autocomplete in the inset; both borders span the terminal.
          const lines = super.render(width - indent);
          // Count visual rows after wrapping, excluding borders and autocomplete.
          const rows = this["renderedVisibleLineCount"];
          const padding = " ".repeat(indent);
          for (let i = 1; i < lines.length; i++) {
            if (i === rows + 1) continue;
            if ((editing || parts.tasks?.selected) && i <= rows) {
              lines[i] = lines[i].replace(CURSOR_MARKER, "").replace(cursorStart, "").replace(cursorEnd, "");
            }
            lines[i] = (i === 1 ? prefix : padding) + lines[i];
          }
          this.paddingRows = tui.mode === "fullscreen" ? Math.max(0, 3 - rows) : 0;
          if (this.paddingRows) lines.splice(rows + 1, 0, ...Array(this.paddingRows).fill(""));
          return lines;
        }

        protected renderTopBorder(width: number, hidden: number) {
          width += this.pins.indent;
          this.end = 0;
          if (tui.mode !== "fullscreen" || width < 6 || (hidden && !omarchy)) return super.renderTopBorder(width, hidden);
          const { text, clickWidth } = project.render(room(width));
          this.start = width - visibleWidth(text) - 2;
          this.end = this.start + clickWidth;
          const prefix = super.renderTopBorder(this.start - 1, hidden);
          if (omarchy) return prefix + this.borderColor(` ${text} ─`);
          return prefix + this.borderColor(" ") + ctx.ui.theme.fg("dim", text) + this.borderColor(" ─");
        }

        protected renderBottomBorder(width: number, hidden: number) {
          width += this.pins.indent;
          const tasks = parts.tasks;
          const reserve = hidden ? visibleWidth(`─ ↓ ${hidden} more ─`) : 1;
          const room = width - 4 - reserve;
          if (!tasks?.visible || room < 3) return super.renderBottomBorder(width, hidden);
          const { label, hint } = tasks.label(room);
          const left = this.borderColor("── ") + label + this.borderColor(" ");
          const remaining = width - 4 - visibleWidth(label);
          const rule = remaining - visibleWidth(hint) - 3;
          if (hidden || tasks.viewing || rule < 1) return left + super.renderBottomBorder(remaining, hidden);
          return left + this.borderColor("─".repeat(rule) + " ") + hint + this.borderColor(" ─");
        }

        handleMouse(event: TuiMouseEvent) {
          if (event.type === "click" && event.button === "left" && event.y === 0 && event.x >= this.start && event.x < this.end) {
            project.toggle();
            return { handled: true, render: true };
          }
          const { links, indent } = this.pins;
          if (event.button === "left" && event.y === 1 && event.x < indent) {
            if (event.type === "click") links.find(l => event.x >= l.start && event.x < l.end)?.open();
            return { handled: true };
          }
          const rows = this["renderedVisibleLineCount"];
          const y = event.y > rows ? Math.max(rows + 1, event.y - this.paddingRows) : event.y;
          return super.handleMouse({ ...event, width: event.width - indent, x: Math.max(0, event.x - indent), y });
        }
      }
      const editor = new ProjectEditor(tui, theme, keys, { embedWorkingStatus: omarchy });
      queue = nativeFooter instanceof FooterComponent ? followUps(nativeFooter, tui, ctx, keys, editor) : undefined;
      disconnect = () => { queue?.dispose(); queue = undefined; dispose(); };
      if (reason === "reload") restorePromptHistory(editor, ctx);
      return editor;
    });
  });
}
