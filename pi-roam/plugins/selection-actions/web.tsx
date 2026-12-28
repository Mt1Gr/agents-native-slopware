import { Composer, CopyButton, IconButton, Separator, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
  CodeIcon,
  Popover,
  pageHold,
  ReplyIcon,
  useHeld,
  useMessages,
  useNarrowViewport,
  usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart, useOpenConversation } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useEffect, useRef, useState } from "react";
import { selectedMarkdown } from "./markdown.ts";
import { actions } from "./plugin.ts";
import { type WidgetPick, watchWidgets } from "./widget.ts";

const messages = actions.messages({
  en: {
    label: "Selection actions",
    reply: "Reply",
    copy: "Copy",
    markdown: "Copy as Markdown",
    copied: "Copied",
    failed: "Copy failed",
  },
});

type Pick = {
  anchor: { contextElement: Element; getBoundingClientRect(): DOMRect };
  read(): { text: string; markdown: string } | undefined;
};

function currentPick(sessionId: string, conversation: string, slot: Element): Pick | undefined {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const message = (start instanceof Element ? start : start.parentElement)?.closest(
    "[data-transcript-markdown],[data-transcript-user]",
  );
  if (!message || message.closest("[data-transcript]")?.getAttribute("data-transcript") !== conversation) return;
  const session = message.closest("[data-coding-session],[data-transcript-session],[data-tour-chat]");
  const id =
    session?.getAttribute("data-coding-session") ??
    session?.getAttribute("data-transcript-session") ??
    session?.getAttribute("data-tour-chat");
  // The same conversation can be mounted in more than one pane.
  if (id !== sessionId || message.closest("[data-attach-drop]") !== slot.closest("[data-attach-drop]")) return;

  const selected = range.cloneRange();
  // A paragraph selection can end at the start of the following footer.
  if (!message.contains(range.endContainer)) {
    const tail = range.cloneRange();
    tail.setStartAfter(message);
    if (tail.toString().trim() || !message.closest("[data-transcript-answer]")?.contains(range.endContainer)) return;
    selected.setEnd(message, message.childNodes.length);
  }
  const node = selected.commonAncestorContainer;
  const contextElement = node instanceof Element ? node : node.parentElement;
  if (!contextElement || !selected.getBoundingClientRect().height) return;
  // A bare Range doesn't tell the positioner which scroll containers to track.
  const anchor = { contextElement, getBoundingClientRect: () => selected.getBoundingClientRect() };
  // Streaming can change words or links between the endpoints without a selectionchange.
  const read = () => {
    if (
      !contextElement.isConnected ||
      selection.rangeCount !== 1 ||
      selection.getRangeAt(0) !== range ||
      range.collapsed
    )
      return;
    const text = selection.toString();
    const markdown = selectedMarkdown(message, selected);
    if (text.trim() && markdown) return { text, markdown };
  };
  if (read()) return { anchor, read };
}

function Dismiss({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  useEffect(() => onOpenChange(false), [onOpenChange]);
  return null;
}

// A desktop widget can share a tab group with Chat. Roam unmounts the inactive
// composer, so keep the selection on the page and hand off only to that pane's main chat.
const composers = new WeakMap<Element, { conversation: string; quote: (text: string) => void }>();
const pending = new WeakMap<Element, { conversation: string; text: string }>();

function WidgetActions() {
  const [pick, setPick] = useState<WidgetPick>();
  const popup = usePopup();
  const { onOpenChange } = popup;
  useEffect(() => {
    const controller = new AbortController();
    watchWidgets(controller.signal, (next) => {
      setPick(next);
      onOpenChange(!!next);
    });
    return () => controller.abort();
  }, [onOpenChange]);
  useEffect(() => {
    if (!popup.open) setPick(undefined);
  }, [popup.open]);
  const session = pick?.pane.dataset.codingSession as SessionId | undefined;
  return popup.open && pick && session ? (
    <WidgetToolbar key={session} pick={pick} session={session} popup={popup} />
  ) : null;
}

const noRead = [] as const;
function WidgetToolbar({
  pick,
  session,
  popup,
}: {
  pick: WidgetPick;
  session: SessionId;
  popup: ReturnType<typeof usePopup>;
}) {
  const main = useMainConversation(session);
  const conversation = main.kind === "ready" ? main.main : undefined;
  const feed = useHeld(AgentConversation, conversation ? { session, conversation } : undefined, noRead);
  if (!conversation || feed.kind !== "ready" || !feed.held.can.send) return null;
  const reply = (text: string) => {
    const { pane } = pick;
    const composer = composers.get(pane);
    if (composer?.conversation === conversation) return composer.quote(text);
    const chat = pane.querySelector<HTMLElement>('[data-pane-tab="transcript"] [role="tab"]');
    if (!chat) return;
    const quote = { conversation, text };
    pending.set(pane, quote);
    chat.click();
    window.setTimeout(() => {
      if (pending.get(pane) === quote) pending.delete(pane);
    }, 3000);
  };
  return <Toolbar popup={popup} pick={pick} quote={reply} />;
}

function SelectionActions({ where, focus }: ComposerButtonProps) {
  const { insert } = Composer.useActions();
  const openConversation = useOpenConversation();
  const popup = usePopup();
  const { onOpenChange } = popup;
  const [slot, setSlot] = useState<Element | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<Pick>();
  const { session, conversation } = where;
  useEffect(() => {
    const pane = slot?.closest("[data-coding-session]");
    if (!pane || !conversation || slot?.closest("[data-subagents-pane]")) return;
    const quote = (text: string) => {
      insert([text], { at: "end", startLine: true });
      openConversation?.(conversation);
      requestAnimationFrame(focus);
    };
    composers.set(pane, { conversation, quote });
    const waiting = pending.get(pane);
    pending.delete(pane);
    if (waiting?.conversation === conversation) quote(waiting.text);
    return () => {
      composers.delete(pane);
    };
  }, [slot, conversation, insert, openConversation, focus]);
  useEffect(() => {
    if (!session || !conversation || !slot) return;
    const hide = () => onOpenChange(false);
    const show = () => {
      const next = currentPick(session, conversation, slot);
      setPick(next);
      onOpenChange(!!next);
    };
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let drag: "pressed" | "selecting" | undefined;
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (bar.current?.contains(event.target as Node)) return;
        drag = event.target instanceof Element && event.target.closest("[data-transcript]") ? "pressed" : undefined;
        hide();
      },
      options,
    );
    const finish = () => {
      if (drag === "selecting") show();
      drag = undefined;
    };
    document.addEventListener("pointerup", finish, options);
    document.addEventListener("pointercancel", finish, options);
    window.addEventListener("blur", finish, { signal: controller.signal });
    document.addEventListener(
      "selectionchange",
      () => {
        if (drag) drag = "selecting";
        else show();
      },
      options,
    );
    return () => {
      controller.abort();
      hide();
    };
  }, [session, conversation, slot, onOpenChange]);

  // Roam reserves a row for any child in this slot, even a hidden one.
  if (!slot)
    return (
      <span
        hidden
        ref={(node) => {
          if (node) setSlot(node.parentElement);
        }}
      />
    );
  if (!popup.open || !pick) return null;
  return (
    <Toolbar
      popup={popup}
      pick={pick}
      bar={bar}
      quote={(text) => {
        insert([text], { at: "end", startLine: true });
        focus();
      }}
    />
  );
}

function Toolbar({
  popup,
  pick,
  bar,
  quote,
}: {
  popup: ReturnType<typeof usePopup>;
  pick: Pick;
  bar?: RefObject<HTMLDivElement | null>;
  quote: (text: string) => void;
}) {
  const { t } = useMessages(messages);
  const narrow = useNarrowViewport();
  const { onOpenChange } = popup;
  const reply = () => {
    const value = pick.read();
    onOpenChange(false);
    if (!value) return;
    window.getSelection()?.removeAllRanges();
    quote(`${value.markdown.replace(/^/gm, "> ")}\n\n`);
  };
  return (
    <Popover.Root popup={popup} modal={false}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={pick.anchor}
          side="top"
          sideOffset={6}
          sticky
          render={(props, { anchorHidden }) =>
            anchorHidden ? <Dismiss onOpenChange={onOpenChange} /> : <div {...props} />
          }
        >
          <Popover.Popup
            ref={bar}
            aria-label={t("label")}
            data-selection-actions=""
            initialFocus={false}
            finalFocus={false}
            onMouseDown={(event) => event.preventDefault()}
            style={{
              flexDirection: "row",
              alignItems: "center",
              userSelect: "none",
              padding: "var(--semantic-dimension-space-padding-x-small)",
              gap: "var(--semantic-dimension-space-gap-xx-small)",
            }}
          >
            {(["reply", "copy", "markdown"] as const).map((action) => (
              <Tooltip.Root key={action} disabled={narrow}>
                <Tooltip.Trigger
                  render={
                    action === "reply" ? (
                      <IconButton aria-label={t(action)} density="default" onClick={reply}>
                        <ReplyIcon />
                      </IconButton>
                    ) : (
                      <CopyButton
                        aria-label={t(action)}
                        title=""
                        copiedLabel={t("copied")}
                        errorLabel={t("failed")}
                        density="default"
                        icon={action === "markdown" ? <CodeIcon /> : undefined}
                        value={() => {
                          const value = pick.read();
                          if (!value) throw new Error("Selection no longer available");
                          return action === "markdown" ? value.markdown : value.text;
                        }}
                      />
                    )
                  }
                />
                <Tooltip.Portal>
                  <Tooltip.Positioner side="top">
                    <Tooltip.Popup>{t(action)}</Tooltip.Popup>
                  </Tooltip.Positioner>
                </Tooltip.Portal>
                {action === "reply" && (
                  <Separator
                    orientation="vertical"
                    style={{
                      height: "var(--semantic-dimension-size-icon)",
                      marginInline: "var(--semantic-dimension-space-gap-x-small)",
                    }}
                  />
                )}
              </Tooltip.Root>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  pageHold(self, WidgetActions);
  composerPart(self, { slot: "below", part: actions.id("toolbar"), component: SelectionActions });
});
