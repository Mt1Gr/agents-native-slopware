import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, Text, type TUI } from "@earendil-works/pi-tui";
import { contribute } from "../../tui/prompt.ts";
import type { Tab } from "./panel.ts";

export type Pin = { label: string; open: () => void };

export function pinEditor(tui: TUI) {
  const editor = tui.children.flatMap(c => c instanceof Container ? c.children : [])
    .find(c => c instanceof CustomEditor);
  return editor?.onSubmit && editor.actionHandlers.has("app.message.followUp") ? editor : undefined;
}

function guard(editor: CustomEditor, ctx: ExtensionContext, blocked: (text: string) => boolean) {
  // Pi may run deferred input hooks out of order. Check actual submissions after autocomplete.
  let active = true;
  const submit = editor.onSubmit!;
  const followUp = editor.actionHandlers.get("app.message.followUp")!;
  const warn = () => ctx.ui.notify("Wait for compaction to finish before sending pinned context.", "warning");
  editor.onSubmit = text => {
    if (!active || !text || !blocked(text)) return submit(text);
    editor.setText(text);
    warn();
  };
  editor.onAction("app.message.followUp", () => {
    if (!active) return followUp();
    const text = editor.getExpandedText().trim();
    if (text && blocked(text)) warn();
    else followUp();
  });
  return () => {
    // Pi copies the default editor's callbacks into newly installed editors.
    active = false;
    editor.onSubmit = submit;
    editor.onAction("app.message.followUp", followUp);
  };
}

export function showPins(pi: ExtensionAPI, editor: CustomEditor, ctx: ExtensionContext, tabs: Tab[],
  open: (tab: Tab) => void, blocked: (text: string) => boolean, unsupported: () => void) {
  const pins: Pin[] = tabs.map((tab, i) => ({ label: `[side:${i + 1}]`, open: () => open(tab) }));
  let factory = ctx.ui.getEditorComponent();
  ctx.ui.setWidget("side", tui => {
    let restore = guard(editor, ctx, blocked);
    // A replacement editor has its own submit and follow-up handlers.
    const unsubscribe = ctx.ui.onTerminalInput((): undefined => {
      if (editor.focused && factory === ctx.ui.getEditorComponent()) return;
      const active = pinEditor(tui);
      // A temporary dialog can hide the editor without replacing its factory.
      if (!active) {
        if (factory !== ctx.ui.getEditorComponent()) unsupported();
        return;
      }
      factory = ctx.ui.getEditorComponent();
      if (active === editor) return;
      restore();
      editor = active;
      restore = guard(editor, ctx, blocked);
    });
    const part = contribute(pi, ctx.ui, "slopware:pins", pins);
    const label = new Text(`${pins.map(p => p.label).join(" ")}  /side to unpin`, 1, 0);
    return {
      dispose() { unsubscribe(); restore(); part.dispose(); },
      invalidate: () => label.invalidate(),
      render: width => part.inline() ? [] : label.render(width),
    };
  });
  return () => ctx.ui.setWidget("side", undefined);
}
