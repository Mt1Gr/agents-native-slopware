import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { TruncatedText } from "@earendil-works/pi-tui";
import intercom from "pi-intercom";
import { relaySenderName } from "pi-intercom/cross-machine-envelope.ts";
import type { Message, SessionInfo } from "pi-intercom/types.ts";
import { InlineMessageComponent } from "pi-intercom/ui/inline-message.ts";
import { line } from "../tool-preview/extensions.ts";
import { branchLines } from "../tool-preview/transcript.ts";

type Incoming = { from: SessionInfo; message: Message; replyCommand?: string; bodyText?: string };

export default function setup(pi: ExtensionAPI) {
  intercom(pi);
  // Pi rebuilds the component on resize. Only a global toggle resets local clicks.
  const states = new WeakMap<object, { global: boolean; expanded: boolean; branch?: string }>();
  pi.registerMessageRenderer<Incoming>("intercom_message", (entry, options, theme) => {
    if (!entry.details) return;
    const { from, message, replyCommand, bodyText } = entry.details;
    let state = states.get(entry);
    if (!state || state.global !== options.expanded) {
      state = { global: options.expanded, expanded: options.expanded };
      states.set(entry, state);
    }
    const full = new InlineMessageComponent(from, message, theme, replyCommand, bodyText, false, state);
    const sender = message.crossMachine ? relaySenderName(message.crossMachine.origin) : from.name || from.id.slice(0, 8);
    const count = message.content.attachments?.length;
    const label = [message.crossMachine && theme.fg("warning", "Unverified cross-machine"),
      message.lateReplyTo && "Late reply", count && `${count} attachment${count === 1 ? "" : "s"}`,
      `Message from ${line(sender)}`, message.provenance && `via ${line(message.provenance.extensionName)}`,
    ].filter(Boolean).join(" · ");
    const preview = new TruncatedText(theme.fg("success", "┃ ") + theme.fg("muted", label), options.outputPad);
    return {
      toolPreviewMessage: state,
      invalidate: () => full.invalidate(),
      handleMouse: event => full.handleMouse(event),
      render: width => state.expanded ? full.render(width) : state.branch
        ? branchLines(theme.fg("muted", label), state.branch, theme, options.outputPad, width)
        : preview.render(width),
    };
  });
}
