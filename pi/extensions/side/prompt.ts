import { CustomEditor, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, type TUI } from "@earendil-works/pi-tui";
import type { Tab } from "./panel.ts";

export function showPins(tui: TUI, ctx: ExtensionContext, pins: Tab[], open: (tab: Tab) => void,
  blocked: (text: string) => boolean) {
  // Keep the mounted editor, including its draft, undo history and project-name border.
  const editor = tui.children.flatMap(c => c instanceof Container ? c.children : [])
    .find(c => c instanceof CustomEditor);
  if (!editor) {
    ctx.ui.setWidget("side", [`Side: ${pins.map(tab => tab.title).join(" · ")}  (/side to unpin)`]);
    return () => ctx.ui.setWidget("side", undefined);
  }

  // Pi may run deferred input hooks out of order. Check actual submissions after autocomplete.
  const submit = editor.onSubmit;
  const followUp = editor.actionHandlers.get("app.message.followUp");
  const warn = () => ctx.ui.notify("Wait for compaction to finish before sending pinned context.", "warning");
  editor.onSubmit = text => {
    if (!text || !blocked(text)) return submit?.(text);
    editor.setText(text);
    warn();
  };
  if (followUp) editor.onAction("app.message.followUp", () => {
    const text = editor.getExpandedText().trim();
    if (text && blocked(text)) warn();
    else followUp();
  });

  const render = editor.render;
  const mouse = editor.handleMouse;
  const links: { start: number; end: number; tab: Tab }[] = [];
  let indent = 0;
  editor.render = width => {
    links.length = 0;
    indent = 0;
    let prefix = "";
    const room = Math.min(width - 3, Math.max(9, Math.floor(width / 2)));
    for (const [i, tab] of pins.entries()) {
      const label = `[side:${i + 1}]`;
      const end = indent + label.length;
      const more = pins.length - i;
      if (end + 1 + (more > 1 ? `+${more - 1} `.length : 0) > room) {
        const count = indent ? `+${more} ` : `[+${more}] `;
        if (indent + count.length <= room) {
          prefix += ctx.ui.theme.fg("dim", count);
          indent += count.length;
        }
        break;
      }
      links.push({ start: indent, end, tab });
      prefix += ctx.ui.theme.fg("accent", ctx.ui.theme.underline(label)) + " ";
      indent = end + 1;
    }
    // Let Pi wrap and position the cursor in the space left for the actual draft.
    const lines = render.call(editor, width - indent);
    const bottom = editor["renderedVisibleLineCount"] + 1;
    const padding = " ".repeat(indent);
    return lines.map((line, row) => row === 0 || row === bottom
      ? line + editor.borderColor("─".repeat(indent))
      : (row === 1 ? prefix : padding) + line);
  };
  editor.handleMouse = event => {
    if (event.y === 0) return mouse.call(editor, event);
    if (event.button === "left" && event.y === 1 && event.x < indent) {
      const link = links.find(l => event.x >= l.start && event.x < l.end);
      if (link && event.type === "click") open(link.tab);
      return { handled: true };
    }
    return mouse.call(editor, { ...event, width: event.width - indent, x: Math.max(0, event.x - indent) });
  };
  tui.requestRender();
  return () => {
    editor.onSubmit = submit;
    if (followUp) editor.onAction("app.message.followUp", followUp);
    editor.render = render;
    editor.handleMouse = mouse;
    tui.requestRender();
  };
}
