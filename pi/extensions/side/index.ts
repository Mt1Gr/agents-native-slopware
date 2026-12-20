import { contentText } from "@earendil-works/pi-ai";
import { estimateTokens, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { MouseRegion, Text, type TUI } from "@earendil-works/pi-tui";
import { clean, panel, type Tab } from "./panel.ts";
import { pinEditor, showPins } from "./prompt.ts";
import { reference } from "./reference.ts";

const acceptsPins = (text: string) => !text.startsWith("!") && (!text.startsWith("/") || text.startsWith("/skill:"));

export default function side(pi: ExtensionAPI) {
  const tabs: Tab[] = [];
  let active: Tab | undefined;
  let hide: (() => void) | undefined;
  let refresh: (() => void) | undefined;
  let clearPins: (() => void) | undefined;
  let compacting = false;

  // Pi defers input hooks for drafts queued during compaction, but runs /side immediately.
  pi.on("session_before_compact", () => { compacting = true; });
  pi.on("session_compact", () => { compacting = false; });
  pi.on("session_compact_failed", () => { compacting = false; });

  function reset() {
    hide?.();
    compacting = false;
    clearPins?.();
    clearPins = undefined;
    for (const tab of tabs) tab.running?.abort();
    tabs.length = 0;
    active = undefined;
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
    clearPins = pinned.length ? showPins(pi, editor, ctx, pinned, selected => void open("", ctx, selected),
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

  async function open(args: string, ctx: ExtensionContext, selected = active) {
    if (ctx.mode !== "tui" || hide) return;
    if (!ctx.model) return ctx.ui.notify("Select a model before opening /side.", "warning");
    await ctx.ui.custom<void>((tui, theme, _keys, done) => {
      hide = done;
      refresh = () => tui.requestRender();
      return panel(tui, theme, pi, ctx, tabs, selected, args.trim(), {
        select(tab) { active = tab; },
        pin: tab => pin(tab, ctx, tui),
        update(tab) {
          if (!tabs.includes(tab)) return;
          if (!tab.running && (!hide || active !== tab)) tab.unread = true;
          refresh?.();
        },
        done,
        dispose() { hide = refresh = undefined; },
      });
    }, { overlay: true, overlayOptions: { width: "88%", minWidth: 66, margin: 1 } });
  }

  pi.registerCommand("side", {
    description: "Open side chats or start a new one with /side <question>",
    handler: open,
  });
}
