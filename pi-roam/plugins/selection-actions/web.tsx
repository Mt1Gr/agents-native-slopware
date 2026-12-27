import { Composer, CopyButton, IconButton, Separator, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CodeIcon, Popover, ReplyIcon, useMessages, useNarrowViewport, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { selectedMarkdown } from "./markdown.ts";
import { actions } from "./plugin.ts";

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

function SelectionActions({ where, focus }: ComposerButtonProps) {
  const { t } = useMessages(messages);
  const { insert } = Composer.useActions();
  const popup = usePopup();
  const { onOpenChange } = popup;
  const narrow = useNarrowViewport();
  const [slot, setSlot] = useState<Element | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<Pick>();
  const { session, conversation } = where;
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
  const reply = () => {
    const value = pick.read();
    onOpenChange(false);
    if (!value) return;
    window.getSelection()?.removeAllRanges();
    insert([`${value.markdown.replace(/^/gm, "> ")}\n\n`], { at: "end", startLine: true });
    focus();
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
  composerPart(self, { slot: "below", part: actions.id("toolbar"), component: SelectionActions });
});
