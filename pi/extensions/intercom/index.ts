import type { ExtensionAPI, ExtensionContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, TruncatedText, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import intercom from "pi-intercom";
import { relaySenderName } from "pi-intercom/cross-machine-envelope.ts";
import type { Message, SessionInfo } from "pi-intercom/types.ts";
import { InlineMessageComponent } from "pi-intercom/ui/inline-message.ts";
import { SessionListOverlay } from "pi-intercom/ui/session-list.ts";
import { branchLines, type MessageBranch, messageBranch } from "../../tui/branch.ts";
import { line } from "../../tui/text.ts";

type Incoming = { from: SessionInfo; message: Message; replyCommand?: string; bodyText?: string };

// Intercom 0.19 only exposes a fixed peer count. Let its own windowing keep
// whole peers together, including optional Herdr rows and the position counter.
function fitPicker<T extends ExtensionContext>(ctx: T): T {
  const custom: ExtensionUIContext["custom"] = (factory, options) =>
    ctx.ui.custom(async (tui, theme, keys, done) => {
      const view = await factory(tui, theme, keys, done);
      if (!(view instanceof SessionListOverlay)) return view;
      const render = view.render.bind(view);
      const limit = view["maxVisible"];
      view.render = (width) => {
        const height = tui.terminal.rows;
        view["maxVisible"] = limit;
        let lines = render(width);
        while (lines.length > height && view["maxVisible"] > 1) {
          // Each additional peer takes at least three rows.
          view["maxVisible"] = Math.max(1, view["maxVisible"] - Math.ceil((lines.length - height) / 3));
          lines = render(width);
        }
        if (width >= 3 && width < 54) {
          const enter = keys.getKeys("tui.select.confirm")[0]?.replace(/^enter$/, "↵") ?? "";
          const cancel = keys.getKeys("tui.select.cancel")[0]?.replace(/^escape$/, "esc") ?? "";
          const hint = truncateToWidth(` ${cancel} close  ${enter} chat  h handoff`, width - 2);
          const bar = theme.fg("accent", "│");
          lines[lines.length - 2] = bar + theme.fg("dim", hint) + " ".repeat(width - 2 - visibleWidth(hint)) + bar;
        }
        if (lines.length <= height) return lines;
        // On very short screens even one peer plus the current session won't fit.
        const selected = lines.findIndex((line) => stripTerminalSequences(line).startsWith("│→"));
        const focus = selected < 0 ? lines.length - 5 : selected;
        if (height < 5) return lines.slice(focus, focus + height);
        const page = height - 4;
        const start = Math.max(1, Math.min(focus - Math.floor(page / 2), lines.length - 3 - page));
        return [lines[0], ...lines.slice(start, start + page), ...lines.slice(-3)];
      };
      return view;
    }, options);
  return { ...ctx, ui: { ...ctx.ui, custom } };
}

export default function setup(pi: ExtensionAPI) {
  intercom({
    ...pi,
    registerMessageRenderer(type, renderer) {
      // Our renderer below owns this type, with or without transcript grouping.
      if (type !== "intercom_message") pi.registerMessageRenderer(type, renderer);
    },
    registerCommand(name, command) {
      pi.registerCommand(
        name,
        name === "intercom"
          ? {
              ...command,
              handler: (args, ctx) => command.handler(args, fitPicker(ctx)),
            }
          : command,
      );
    },
    registerShortcut(key, shortcut) {
      pi.registerShortcut(
        key,
        key === "alt+m"
          ? {
              ...shortcut,
              handler: (ctx) => shortcut.handler(fitPicker(ctx)),
            }
          : shortcut,
      );
    },
  });
  // Pi rebuilds the component on resize. Only a global toggle resets local clicks.
  const states = new WeakMap<object, MessageBranch & { global: boolean }>();
  pi.registerMessageRenderer<Incoming>("intercom_message", (entry, options, theme) => {
    if (!entry.details) return;
    const { from, message, replyCommand, bodyText } = entry.details;
    let state = states.get(entry);
    if (!state || state.global !== options.expanded) {
      state = { global: options.expanded, expanded: options.expanded };
      states.set(entry, state);
    }
    const full = new InlineMessageComponent(from, message, theme, replyCommand, bodyText, false, state);
    const sender = message.crossMachine
      ? relaySenderName(message.crossMachine.origin)
      : from.name || from.id.slice(0, 8);
    const count = message.content.attachments?.length;
    const label = [
      message.crossMachine && theme.fg("warning", "Unverified cross-machine"),
      message.lateReplyTo && "Late reply",
      count && `${count} attachment${count === 1 ? "" : "s"}`,
      `Message from ${line(sender)}`,
      message.provenance && `via ${line(message.provenance.extensionName)}`,
    ]
      .filter(Boolean)
      .join(" · ");
    const preview = new TruncatedText(theme.fg("success", "┃ ") + theme.fg("muted", label), options.outputPad);
    return {
      [messageBranch]: state,
      invalidate: () => full.invalidate(),
      handleMouse: (event) => full.handleMouse(event),
      render: (width) =>
        state.expanded
          ? full.render(width)
          : state.branch
            ? branchLines(theme.fg("muted", label), theme, options.outputPad, width)
            : preview.render(width),
    };
  });
}
