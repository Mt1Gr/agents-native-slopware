import { CustomEditor, FooterComponent, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, mixColors, sliceByColumn, stripTerminalSequences, truncateToWidth, visibleWidth, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { restorePromptHistory } from "../../editor-history.ts";

type LabelFactory = (pi: ExtensionAPI, ctx: ExtensionContext) => Promise<{
  branch: () => string | null;
  render(room: number): { text: string; clickWidth: number };
  overflow(room: number, width: number): string[];
  toggle(): void;
}>;
type TaskSummary = {
  label(room: number): { label: string; hint: string };
  border(width: number, hidden: number): string;
};

export default function promptBox(pi: ExtensionAPI) {
  let createLabel: LabelFactory | undefined;
  let restoreSelection: (() => void) | undefined;
  pi.on("session_shutdown", () => restoreSelection?.());
  // Agree on a single editor before resources_discover, regardless of extension order.
  pi.on("session_start", () => {
    pi.events.emit("prompt-box:project-path", (factory: LabelFactory) => { createLabel = factory; });
  });
  pi.on("resources_discover", async ({ reason }, ctx) => {
    if (ctx.mode !== "tui" || ctx.ui.getEditorComponent()) return;
    let terminal: TUI | undefined;
    ctx.ui.setWidget("prompt-box", tui => {
      terminal = tui;
      return new Container();
    });
    ctx.ui.setWidget("prompt-box", undefined);
    // Pi remounts the same editor when /settings switches screen modes.
    const dock = terminal?.children.at(-1);
    const mounted = dock instanceof Container ? dock.children[0] : undefined;
    if (!(mounted instanceof FooterComponent)) return;
    const footer = mounted;

    const project = await createLabel?.(pi, ctx);
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      const rounded = (width: number) => tui.mode === "fullscreen" && width >= 20;
      // Let Pi format routed models, auto-compaction and context warnings before it truncates the row.
      function details() {
        const row = footer.render(512)[1];
        const plain = stripTerminalSequences(row);
        const match = /((?:[\d.]+%|\?)\/\S+(?: \(auto\))?)(.*?) {2,}(.+)$/.exec(plain);
        if (!match) return undefined;
        const usage = sliceByColumn(row, visibleWidth(plain.slice(0, match.index)), visibleWidth(match[1]));
        return { usage, model: match[3], totals: (plain.slice(0, match.index) + match[2]).trim() };
      }
      let context = "";
      let info: ReturnType<typeof details>;
      const edge = (s: string) => {
        const theme = ctx.ui.theme;
        return theme.style(s, { fg: mixColors(theme.colors.muted, theme.colors.text, 0.55, "srgb") });
      };
      const room = (width: number) => width - 9 - visibleWidth(context);
      class PromptEditor extends CustomEditor {
        private start = 0;
        private end = 0;
        private bottom = 0;
        private extra = 0;
        private padding = 0;
        private tasks?: TaskSummary;

        setTaskSummary(render: TaskSummary) {
          this.tasks = render;
          return () => { this.tasks = undefined; };
        }

        setPaddingX(padding: number) { this.padding = padding; }

        render(width: number) {
          this.end = this.bottom = this.extra = 0;
          super.setPaddingX(rounded(width) ? Math.max(2, this.padding) : this.padding);
          const lines = super.render(width);
          if (!rounded(width)) return lines;
          // The bottom border separates editable rows from Pi's completion menu.
          const stop = lines.indexOf("");
          this.extra = Math.max(0, 4 - stop);
          this.bottom = stop + this.extra;
          const side = edge("│");
          for (let i = 1; i < stop; i++) lines[i] = side + lines[i].slice(1, -1) + side;
          const blank = side + " ".repeat(width - 2) + side;
          lines.splice(stop, 1, ...Array(this.extra).fill(blank), this.lowerBorder(width));
          return lines;
        }

        above = 0;
        below = 0;
        protected renderBottomBorder(width: number, hidden: number) {
          if (!rounded(width)) return this.tasks?.border(width, hidden) ?? super.renderBottomBorder(width, hidden);
          this.below = hidden;
          return "";
        }

        protected renderTopBorder(width: number, hidden: number) {
          if (rounded(width)) {
            this.above = hidden;
            info = details();
            context = hidden ? "" : info?.usage ?? "";
            if (visibleWidth(context) > width - 17) {
              context = sliceByColumn(context, 0, stripTerminalSequences(context).split("/")[0].length);
            }
            if (hidden && !this.tasks) return edge("╭") + super.renderTopBorder(width - 2, hidden) + edge("╮");
            let model = hidden ? `↑ ${hidden} more` : info?.model ?? "";
            // Leave a cell of rule between the labels. Scroll counts must fit in full.
            const tasks = this.tasks?.label(Math.max(0, width - 9 - (hidden ? visibleWidth(model) : 4)));
            let label = tasks?.label ?? "";
            const room = width - 6 - (label ? visibleWidth(label) + 3 : 0);
            if (visibleWidth(model) > room) model = model.replace(/^\([^)]+\) /, "");
            if (tasks?.hint && visibleWidth(tasks.hint) + 3 + visibleWidth(model) <= room) {
              label += ctx.ui.theme.fg("muted", " · ") + tasks.hint;
            }
            const left = label ? edge("╭─ ") + label + " " : edge("╭");
            const right = model ? this.borderColor(` ${truncateToWidth(model, room)} `) + edge("─╮") : edge("╮");
            return left + edge("─".repeat(width - visibleWidth(left) - visibleWidth(right))) + right;
          }
          return super.renderTopBorder(width, hidden);
        }

        private lowerBorder(width: number) {
          if (this.below) {
            return edge("╰") + super.renderBottomBorder(width - 2, this.below) + edge("╯");
          }
          const label = project?.render(room(width));
          const text = label?.text ?? stripTerminalSequences(footer.render(room(width))[0]);
          this.start = width - visibleWidth(text) - 3;
          this.end = this.start + (label?.clickWidth ?? 0);
          // The sliced footer can leave faint text enabled across the border.
          const left = context ? edge("╰─ ") + context + "\x1b[22m " : edge("╰");
          return left + edge("─".repeat(this.start - 1 - visibleWidth(left))) + ctx.ui.theme.fg("dim", ` ${text} `) + edge("─╯");
        }

        // Pi 1.10 uses the same internal column bounds for highlighting and copying.
        // Limit only selections started inside this draft, leaving Pi in charge of the clipboard.
        private selectDraft(event: TuiMouseEvent) {
          const original = Reflect.get(Object.getPrototypeOf(tui), "getSelectionColumns");
          if (typeof original !== "function") return;
          const top = event.screenY - event.y;
          const bottom = top + this.bottom;
          const padding = this.getPaddingX();
          Reflect.set(tui, "getSelectionColumns", function (this: TUI, line: string, row: number, ...args: unknown[]) {
            const columns = original.call(this, line, row, ...args);
            if (row > top && row < bottom) {
              columns.start = Math.max(columns.start, padding);
              columns.end = Math.min(columns.end, event.width - padding);
            }
            return columns;
          });
          restoreSelection = () => {
            if (tui.mode === "fullscreen") Reflect.set(tui, "getSelectionColumns", original);
            restoreSelection = undefined;
          };
        }

        handleMouse(event: TuiMouseEvent) {
          if (event.type === "press" && event.button === "left" && event.y > 0 && event.y < this.bottom) {
            this.selectDraft(event);
          }
          if (project && event.type === "click" && event.button === "left" && event.y === this.bottom && event.x >= this.start && event.x < this.end) {
            project.toggle();
            return { handled: true, render: true };
          }
          if (this.extra && event.y > this.bottom - this.extra) {
            return super.handleMouse({ ...event, y: Math.max(this.bottom - this.extra, event.y - this.extra) });
          }
          return super.handleMouse(event);
        }
      }
      const editor = new PromptEditor(tui, theme, keys);
      if (reason === "reload") restorePromptHistory(editor, ctx);
      ctx.ui.onTerminalInput(data => {
        // A new press anywhere ends the previous selection. SGR drag reports start at 32.
        const mouse = restoreSelection && /^\x1b\[<(\d+);\d+;\d+M$/.exec(data);
        if (mouse && Number(mouse[1]) < 32) restoreSelection?.();
        return undefined;
      });
      ctx.ui.setFooter((_, theme, data) => {
        if (project) project.branch = () => data.getGitBranch();
        return {
          invalidate() { footer.invalidate(); },
          render(width) {
            const lines = footer.render(width);
            // Native selectors replace the editor, and scroll indicators can replace its labels.
            if (!rounded(width) || !info || !tui.children.some(c => c instanceof Container && c.children.includes(editor))) return lines;
            const stats = lines.slice(editor.above ? 1 : 2);
            if (!editor.above) {
              const totals = [info.totals, editor.below ? info.usage : ""].filter(Boolean).join(" ");
              if (totals) stats.unshift(theme.fg("dim", truncateToWidth(totals, width)));
            }
            if (editor.below) stats.unshift(lines[0]);
            else if (project) stats.unshift(...project.overflow(room(width), width));
            return stats;
          },
        };
      });
      return editor;
    });
  });
}
