import { Button, Composer, CopyButton, Separator, Tooltip } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CodeIcon, Popover, ReplyIcon, useMessages, useNarrowViewport, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { selectedMarkdown } from "./markdown.ts";
import { actions } from "./plugin.ts";

const messages = actions.messages({ en: {
  label: "Selection actions", reply: "Reply", copy: "Copy", markdown: "Copy as Markdown",
  copied: "Copied", failed: "Copy failed",
} });

type Pick = { text: string; markdown: string; anchor: Range };

function SelectionActions({ where, focus }: ComposerButtonProps) {
  const { t } = useMessages(messages);
  const { insert } = Composer.useActions();
  const popup = usePopup();
  const { onOpenChange } = popup;
  const narrow = useNarrowViewport();
  const bar = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<Pick>();
  useEffect(() => {
    if (!where.conversation) return;
    const hide = () => onOpenChange(false);
    const show = () => {
      hide();
      const selection = window.getSelection();
      if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const message = (node instanceof Element ? node : node.parentElement)?.closest("[data-transcript-markdown],[data-transcript-user]");
      if (!message || message.closest("[data-transcript]")?.getAttribute("data-transcript") !== where.conversation) return;
      const session = message.closest("[data-coding-session],[data-transcript-session]");
      if ((session?.getAttribute("data-coding-session") ?? session?.getAttribute("data-transcript-session")) !== where.session) return;
      const text = selection.toString();
      if (!text.trim()) return;
      if (!range.getBoundingClientRect().height) return;
      setPick({ text, markdown: selectedMarkdown(message, range) || text, anchor: range.cloneRange() });
      onOpenChange(true);
    };
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    let dragging = false;
    document.addEventListener("pointerdown", event => {
      if (bar.current?.contains(event.target as Node)) return;
      dragging = event.target instanceof Element && !!event.target.closest("[data-transcript]");
      hide();
    }, options);
    document.addEventListener("pointerup", () => {
      if (dragging) show();
      dragging = false;
    }, options);
    document.addEventListener("pointercancel", () => { dragging = false; }, options);
    document.addEventListener("selectionchange", () => { if (!dragging) show(); }, options);
    window.addEventListener("scroll", hide, options);
    window.addEventListener("resize", hide, options);
    return () => controller.abort();
  }, [where.conversation, where.session, onOpenChange]);

  if (!popup.open || !pick) return null;
  const reply = () => {
    window.getSelection()?.removeAllRanges();
    insert([`${pick.markdown.replace(/^/gm, "> ")}\n\n`], { startLine: true });
    focus();
    onOpenChange(false);
  };
  return (
    <Popover.Root popup={popup} modal={false}>
      <Popover.Portal>
        <Popover.Positioner anchor={pick.anchor} side="top" sideOffset={6}>
          <Popover.Popup ref={bar} aria-label={t("label")} data-selection-actions=""
            initialFocus={false} finalFocus={false} onMouseDown={event => event.preventDefault()}
            style={{ flexDirection: "row", alignItems: "center", padding: 4, gap: 2, userSelect: "none" }}>
            <Button density="compact" hierarchy="tertiary" iconStart={<ReplyIcon />} onClick={reply}>
              {t("reply")}
            </Button>
            <Separator orientation="vertical" style={{ height: 16, marginInline: 4 }} />
            {(["copy", "markdown"] as const).map(action => (
              <Tooltip.Root key={action} disabled={narrow}>
                <Tooltip.Trigger render={
                  <CopyButton aria-label={t(action)} title="" copiedLabel={t("copied")} errorLabel={t("failed")}
                    density="default" icon={action === "markdown" ? <CodeIcon /> : undefined}
                    value={action === "markdown" ? pick.markdown : pick.text} />
                } />
                <Tooltip.Portal>
                  <Tooltip.Positioner side="top"><Tooltip.Popup>{t(action)}</Tooltip.Popup></Tooltip.Positioner>
                </Tooltip.Portal>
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
