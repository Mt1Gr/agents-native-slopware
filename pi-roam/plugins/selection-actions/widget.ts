import { selectedMarkdown } from "./markdown.ts";

// Runs inside the opaque sandbox. Keep this and the Markdown reader self-contained.
function watchSelection(markdown: typeof selectedMarkdown) {
  const channel = "mtgr.selection-actions";
  if (Reflect.has(window, channel)) return;
  Reflect.set(window, channel, true);
  let dragging = false;
  // Live widgets can change the selected words or a link without a selectionchange.
  const observer = new MutationObserver((changes) => {
    const selection = getSelection();
    if (!selection?.rangeCount) return hide();
    const range = selection.getRangeAt(0);
    if (changes.some(({ target }) => range.intersectsNode(target))) show();
  });
  const hide = () => {
    observer.disconnect();
    parent.postMessage({ channel }, "*");
  };
  const show = () => {
    if (dragging) return;
    const selection = getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return hide();
    const range = selection.getRangeAt(0);
    const root = range.commonAncestorContainer;
    const element = root instanceof Element ? root : root.parentElement;
    if (element instanceof HTMLElement && element.isContentEditable) return hide();
    if (document.activeElement?.matches("input,textarea,select")) return hide();
    if (
      Array.from(element?.querySelectorAll<HTMLElement>("[contenteditable]") ?? []).some(
        (editor) => editor.isContentEditable && range.intersectsNode(editor),
      )
    )
      return hide();
    const { x, y, width, height } = range.getBoundingClientRect();
    const text = selection.toString();
    if (!text.trim() || !width || !height) return hide();
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    parent.postMessage({ channel, x, y, width, height, text, markdown: markdown(document.body, range, true) }, "*");
  };
  document.addEventListener(
    "pointerdown",
    () => {
      dragging = true;
      hide();
    },
    true,
  );
  const finish = () => {
    dragging = false;
    show();
  };
  document.addEventListener("pointerup", finish, true);
  document.addEventListener("pointercancel", finish, true);
  document.addEventListener("selectionchange", show);
  window.addEventListener("blur", () => observer.disconnect());
  window.addEventListener("resize", hide);
  document.addEventListener("scroll", hide, true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") hide();
    },
    true,
  );
}

const selector = "[data-coding-session] iframe[data-html-widgets-frame]";

export type WidgetPick = {
  pane: HTMLElement;
  anchor: { contextElement: HTMLIFrameElement; getBoundingClientRect(): DOMRect };
  read(): { text: string; markdown: string } | undefined;
};

export function watchWidgets(signal: AbortSignal, update: (pick?: WidgetPick) => void) {
  // Roam's widget bridge accepts run messages only from the frame's parent.
  const attach = (frame: HTMLIFrameElement) => {
    frame.contentWindow?.postMessage(
      {
        channel: "pi.html-widgets",
        kind: "run",
        id: "",
        code: `(${watchSelection})(${selectedMarkdown})`,
      },
      "*",
    );
  };
  document.querySelectorAll<HTMLIFrameElement>(selector).forEach(attach);
  window.addEventListener(
    "message",
    ({ data, source }) => {
      // The bridge listens before widgets finish loading external resources.
      if (data?.channel === "pi.html-widgets" && data.kind === "ready") {
        for (const widget of document.querySelectorAll<HTMLIFrameElement>(selector)) {
          if (widget.contentWindow === source) attach(widget);
        }
        return;
      }
      const frame = document.activeElement;
      if (
        data?.channel !== "mtgr.selection-actions" ||
        !(frame instanceof HTMLIFrameElement) ||
        !frame.matches(selector) ||
        frame.contentWindow !== source
      )
        return;
      const pane = frame.closest<HTMLElement>("[data-coding-session]");
      if (!pane || !frame.checkVisibility()) return;
      // A widget is untrusted. It can suggest a selection inside itself, never invoke an action.
      const { x, y, width, height, text, markdown } = data;
      if (
        ![x, y, width, height].every(Number.isFinite) ||
        width <= 0 ||
        height <= 0 ||
        typeof text !== "string" ||
        !text.trim() ||
        typeof markdown !== "string" ||
        !markdown.trim()
      )
        return update();
      const left = Math.max(0, x);
      const top = Math.max(0, y);
      const w = Math.min(frame.clientWidth, x + width) - left;
      const h = Math.min(frame.clientHeight, y + height) - top;
      if (w <= 0 || h <= 0) return update();
      update({
        pane,
        anchor: {
          contextElement: frame,
          getBoundingClientRect() {
            const rect = frame.getBoundingClientRect();
            return new DOMRect(rect.left + left, rect.top + top, w, h);
          },
        },
        read: () =>
          pane.contains(frame) && frame.isConnected && frame.checkVisibility() ? { text, markdown } : undefined,
      });
    },
    { signal },
  );
}
