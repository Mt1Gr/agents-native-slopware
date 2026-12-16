import { estimateTokens, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { MouseRegion, Text } from "@earendil-works/pi-tui";
import { clean, panel, type Tab } from "./panel.ts";

export default function side(pi: ExtensionAPI) {
  const tabs: Tab[] = [];
  let active: Tab | undefined;
  let hide: (() => void) | undefined;
  let refresh: (() => void) | undefined;

  function reset(_: unknown, ctx: ExtensionContext) {
    hide?.();
    if (tabs.some(tab => tab.pending)) ctx.ui.setStatus("side", undefined);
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

  function append(tab: Tab, ctx: ExtensionCommandContext) {
    const end = tab.turns.length;
    if (tab.pending || tab.shared === end) return;
    const content = ["Side chat · Reference only. Do not act on this exchange unless asked.",
      ...tab.turns.slice(tab.shared).map(({ question, answer }) => `User: ${question}\n\nAssistant: ${answer}`),
    ].join("\n\n");

    function deliver() {
      const usage = ctx.getContextUsage();
      const size = estimateTokens({ role: "user", content, timestamp: Date.now() });
      if (usage && size > usage.contextWindow - (usage.tokens ?? 0)) {
        return "Not enough room in main. Run /compact there, then retry.";
      }
      // Pi 1.10 appends synchronously when idle, but sendMessage returns no acknowledgement.
      const previous = ctx.sessionManager.getLeafId();
      pi.sendMessage({ customType: "side", display: true, content, details: { title: tab.title } }, { triggerTurn: false });
      const entry = ctx.sessionManager.getLeafEntry();
      if (entry?.type !== "custom_message" || entry.id === previous || entry.customType !== "side" || entry.content !== content) {
        return "Could not append context. Retry in /side.";
      }
      tab.shared = end;
    }

    if (ctx.isIdle()) return deliver();
    tab.pending = true;
    ctx.ui.setStatus("side", "Side · Append pending");
    void ctx.waitForIdle().then(() => {
      if (!tabs.includes(tab)) return;
      tab.pending = false;
      if (!tabs.some(t => t.pending)) ctx.ui.setStatus("side", undefined);
      const error = deliver();
      if (error) ctx.ui.notify(error, "warning");
      refresh?.();
    });
  }

  pi.registerCommand("side", {
    description: "Open side chats or start a new one with /side <question>",
    handler: async (args, ctx) => {
      if (ctx.mode !== "tui" || hide) return;
      if (!ctx.model) return ctx.ui.notify("Select a model before opening /side.", "warning");
      await ctx.ui.custom<void>((tui, theme, _keys, done) => {
        hide = done;
        refresh = () => tui.requestRender();
        return panel(tui, theme, pi, ctx, tabs, active, args.trim(), {
          select(tab) { active = tab; },
          append: tab => append(tab, ctx),
          update(tab) {
            if (!tabs.includes(tab)) return;
            if (!tab.running && (!hide || active !== tab)) tab.unread = true;
            refresh?.();
          },
          done,
          dispose() { hide = refresh = undefined; },
        });
      }, { overlay: true, overlayOptions: { width: "88%", minWidth: 66, margin: 1 } });
    },
  });
}
