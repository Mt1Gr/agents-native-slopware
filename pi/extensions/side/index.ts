import { contentText } from "@earendil-works/pi-ai";
import { estimateTokens, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { HStack, isViewportTUI, MouseRegion, Text, type Component, type OverlayHandle, type TUI } from "@earendil-works/pi-tui";
import { withoutCursor } from "../../tui/text.ts";
import { createSideAgent, watchMain } from "./agent.ts";
import { clean, panel, type Tab } from "./panel.ts";
import { pinEditor, showPins } from "./prompt.ts";
import { reference } from "./reference.ts";

const acceptsPins = (text: string) => !text.startsWith("!") && (!text.startsWith("/") || text.startsWith("/skill:"));

const drawerWidth = (width: number) => Math.max(1, Math.floor(width / 3));

// Pi provides these on TuiBase but omits them from the extension's TUI interface.
type DrawerHost = TUI & {
  getMountedRoots(): readonly Component[];
  getFocusedComponent(): Component | null;
};

// Keep Pi's overlay focus and mouse handling, but reserve its columns in the underlying layout.
function reserveDrawer(tui: DrawerHost) {
  if (isViewportTUI(tui)) {
    const [main] = tui.getMountedRoots();
    const space = { render: (width: number) => [" ".repeat(drawerWidth(width))], invalidate() {} };
    tui.setLayoutRoot(new HStack([{ component: main, basis: 0, grow: 1 }, space]));
    return () => tui.setLayoutRoot(main);
  }
  // Regular mode stacks the transcript and dock from the top. Fill any spare rows
  // before the dock so a short conversation doesn't leave the editors at different heights.
  const [document, ...dock] = tui.children;
  const restore = tui.children.map(child => {
    const render = child.render;
    child.render = width => {
      const lines = render.call(child, Math.max(1, width - drawerWidth(width)));
      if (child !== document || lines.length >= tui.terminal.rows) return lines;
      const gap = tui.terminal.rows - lines.length - dock.reduce((n, part) => n + part.render(width).length, 0);
      return gap > 0 ? [...lines, ...Array(gap).fill("")] : lines;
    };
    return () => { child.render = render; };
  });
  return () => restore.forEach(undo => undo());
}

export default function side(pi: ExtensionAPI) {
  const tabs: Tab[] = [];
  let active: Tab | undefined;
  let hide: (() => void) | undefined;
  let refresh: (() => void) | undefined;
  const calls = watchMain(pi, () => refresh?.());
  let clearPins: (() => void) | undefined;
  let compacting = false;

  // Pi defers input hooks for drafts queued during compaction, but runs /side immediately.
  pi.on("session_before_compact", () => { compacting = true; });
  pi.on("session_compact", () => { compacting = false; });
  pi.on("session_compact_failed", () => { compacting = false; });

  const closing = new Set<Promise<void>>();
  function discard(tab: Tab, ctx: ExtensionContext) {
    tab.running?.abort();
    const cleanup = tab.ask.dispose()
      .catch(error => ctx.ui.notify(`Side cleanup failed: ${error}`, "warning"))
      .finally(() => closing.delete(cleanup));
    closing.add(cleanup);
  }

  async function reset(_: unknown, ctx: ExtensionContext) {
    hide?.();
    compacting = false;
    clearPins?.();
    clearPins = undefined;
    for (const tab of tabs) discard(tab, ctx);
    tabs.length = 0;
    active = undefined;
    await Promise.all(closing);
  }
  pi.on("session_shutdown", reset);
  pi.on("session_tree", reset);

  pi.registerMessageRenderer<{title: string}>("side", (message, options, theme) => {
    if (typeof message.content !== "string" || !message.details) return;
    const text = new Text("", options.outputPad, 0);
    let expanded = options.expanded;
    const title = clean(message.details.title);
    const content = clean(message.content);
    function render() {
      text.setText(theme.fg("accent", expanded ? "▾ Side  " : "▸ Side  ") + title + (expanded ? `\n${content}` : ""));
    }
    render();
    return new MouseRegion(text, event => {
      if (event.button !== "left" || event.y !== 0) return;
      if (event.type === "press") return { handled: true };
      if (event.type !== "click") return;
      expanded = !expanded;
      render();
      return { handled: true, render: true };
    });
  });

  const pins = () => tabs.filter(tab => tab.pinned);

  function tooLarge(ctx: ExtensionContext, content: string) {
    const usage = ctx.getContextUsage();
    return usage && estimateTokens({ role: "user", content, timestamp: Date.now() }) > usage.contextWindow - (usage.tokens ?? 0);
  }

  const warning = "Not enough room in main. Run /compact there, then retry.";
  function unpinUnsupported(ctx: ExtensionContext): undefined {
    for (const tab of tabs) tab.pinned = undefined;
    clearPins?.();
    clearPins = undefined;
    ctx.ui.notify("Side context unpinned. This editor cannot safely submit it.", "warning");
  }

  function pin(tab: Tab, ctx: ExtensionContext, tui: TUI) {
    if (compacting) return "Wait for compaction to finish before changing pins.";
    if (tab.submitted && ctx.hasPendingMessages()) return "Wait for the queued message before pinning this chat again.";
    const editor = pinEditor(tui);
    if (!editor) {
      if (tab.pinned) return unpinUnsupported(ctx);
      return "This editor cannot safely submit pinned context.";
    }
    tab.submitted = undefined;
    tab.pinned = tab.pinned ? undefined : tab.turns.length;
    const pinned = pins();
    if (tab.pinned && tooLarge(ctx, pinned.map(reference).join("\n\n"))) {
      tab.pinned = undefined;
      return warning;
    }
    clearPins?.();
    clearPins = pinned.length ? showPins(pi, editor, ctx, pinned, selected => open("", ctx, selected),
      text => compacting && acceptsPins(text), () => unpinUnsupported(ctx)) : undefined;
  }

  pi.on("input", (event, ctx) => {
    if (event.source !== "interactive") return;
    // Skill Picker can already have expanded a $mention to a native skill prompt.
    if (!acceptsPins(event.text)) return;
    const pinned = pins();
    if (!pinned.length) return;
    const refs = pinned.map(reference);
    const draft = /^\/skill:\S+$/.test(event.text) ? event.text + " " : event.text;
    const text = [draft, ...refs].join("\n\n");
    if (tooLarge(ctx, text)) {
      ctx.ui.setEditorText([event.text, ctx.ui.getEditorText()].filter(Boolean).join("\n\n"));
      ctx.ui.notify(warning, "warning");
      return { action: "handled" };
    }
    for (const [i, tab] of pinned.entries()) {
      tab.submitted = { end: tab.pinned!, reference: refs[i] };
      tab.pinned = undefined;
    }
    clearPins?.();
    clearPins = undefined;
    return { action: "transform", text, images: event.images };
  });

  // Input can still fail validation or be intercepted. Only delivery commits the snapshot.
  pi.on("message_start", ({ message }) => {
    if (message.role !== "user" || !tabs.some(tab => tab.submitted)) return;
    const text = contentText(message.content, "");
    for (const tab of tabs) {
      if (!tab.submitted || !text.includes(tab.submitted.reference)) continue;
      tab.shared = tab.submitted.end;
      tab.submitted = undefined;
      refresh?.();
    }
  });

  function open(args: string, ctx: ExtensionContext, selected = active) {
    if (ctx.mode !== "tui" || hide) return;
    if (!ctx.model) return ctx.ui.notify("Select a model before opening /side.", "warning");
    let terminal: TUI["terminal"];
    let main: Component | null;
    let restoreEditor: (() => void) | undefined;
    function onHandle(drawer: OverlayHandle) {
      const editor = main;
      if (!editor?.handleMouse) return;
      const { handleMouse, render } = editor;
      editor.handleMouse = event => {
        const result = handleMouse.call(editor, event);
        // Otherwise Pi restores the overlay on the first keystroke after the click.
        if (result?.focus && drawer.isFocused()) drawer.unfocus();
        return result;
      };
      editor.render = width => {
        const rows = render.call(editor, width);
        return drawer.isFocused() ? rows.map(withoutCursor) : rows;
      };
      restoreEditor = () => {
        editor.handleMouse = handleMouse;
        editor.render = render;
      };
    }
    // Let Pi accept main prompts while the drawer stays open.
    void ctx.ui.custom<void>((ui, theme, _keys, done) => {
      const tui = ui as DrawerHost;
      terminal = tui.terminal;
      const restore = reserveDrawer(tui);
      main = tui.getFocusedComponent();
      hide = done;
      refresh = () => tui.requestRender();
      return panel(tui, theme, tabs, selected, args.trim(), {
        calls, discard: tab => discard(tab, ctx), isIdle: () => ctx.isIdle(),
        createAgent: () => createSideAgent(ctx, pi, calls),
        select(tab) { active = tab; },
        pin: tab => pin(tab, ctx, tui),
        update(tab) {
          if (!tabs.includes(tab)) return;
          if (!tab.running && (!hide || active !== tab)) tab.unread = true;
          refresh?.();
        },
        done,
        dispose() {
          restoreEditor?.();
          restore();
          hide = refresh = undefined;
        },
      });
    }, { overlay: true, onHandle,
      overlayOptions: { anchor: "top-right", get width() { return drawerWidth(terminal.columns); } } })
      .catch(error => ctx.ui.notify(String(error), "error"));
  }

  pi.registerCommand("side", {
    description: "Open side chats or start a new one with /side <question>",
    async handler(args, ctx) { open(args, ctx); },
  });
}
