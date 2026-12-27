import { stripVTControlCharacters } from "node:util";
import {
  ExtensionEditorComponent,
  getSelectListTheme,
  keyHint,
  type AgentSession,
  type ExtensionContext,
  type FooterComponent,
  type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  SelectList,
  TruncatedText,
  truncateToWidth,
  type Component,
  type TUI,
} from "@earendil-works/pi-tui";

export function followUps(
  footer: FooterComponent,
  tui: TUI,
  ctx: ExtensionContext,
  keys: KeybindingsManager,
  prompt: Component,
) {
  // Pi exposes no extension API for editing the native queue. Keep the agent's
  // messages and the session's display texts in sync without replaying input hooks.
  const session: AgentSession = footer["session"];
  const queue: { messages: typeof session.messages } = session?.agent?.["followUpQueue"];
  if (!Array.isArray(queue?.messages) || typeof session["_emitQueueUpdate"] !== "function") return;
  const previous = session.agent.followUpMode;
  session.agent.followUpMode = "one-at-a-time";

  // Don't let duplicate follow-up rows crowd the selection off a short screen.
  // Pi rebuilds these rows on queue_update and after submission.
  let open = false;
  const pending = tui.children[1];
  const add = pending instanceof Container ? pending.addChild : undefined;
  if (pending instanceof Container && add) {
    pending.addChild = (child) => {
      if (child instanceof TruncatedText && session.getFollowUpMessages().length) {
        const text = stripVTControlCharacters(child["text"]);
        if (text.startsWith("↳ "))
          child["text"] = child["text"].replace("edit all queued messages", "edit a follow-up");
        if (text.startsWith("Follow-up: ") || text.startsWith("↳ ")) {
          const render = child.render.bind(child);
          child.render = (width) => (open ? [] : render(width));
        }
      }
      add.call(pending, child);
    };
  }

  // Pi's ui.select and ui.editor replace the prompt. Mount the same controls
  // above it instead, returning focus to the existing draft on either exit.
  function dialog(create: (done: (value?: string) => void) => SelectList | ExtensionEditorComponent) {
    return new Promise<string | undefined>((resolve) => {
      const component = create((value) => {
        resolve(value);
        ctx.ui.setWidget("ui-prompt-queue", undefined);
        tui.setFocus(prompt);
      });
      // Fullscreen otherwise sends Page Up/Down to the transcript.
      const focus: Component = component;
      focus.capturesViewportInput = true;
      open = true;
      ctx.ui.setWidget("ui-prompt-queue", (_, theme) => ({
        render(width) {
          const picking = component instanceof SelectList;
          const title = picking ? "Edit follow-up" : "Edit follow-up · clear to remove";
          const hint = picking ? keyHint("tui.select.confirm", "select") : keyHint("tui.input.submit", "save");
          const body = picking
            ? component.render(width)
            : [...component["editor"].render(width), ...component["externalEditorStatus"].render(width)];
          return [
            truncateToWidth(theme.fg("accent", ` ${title}`), width),
            ...body,
            truncateToWidth(` ${hint}  ${keyHint("tui.select.cancel", "cancel")}`, width),
          ];
        },
        invalidate: () => component.invalidate(),
        dispose() {
          open = false;
          resolve(undefined);
        },
      }));
      tui.setFocus(focus);
    });
  }

  const users = () => queue.messages.filter((message) => message.role === "user");
  async function edit() {
    const messages = users();
    const texts = [...session.getFollowUpMessages()];
    const choice =
      texts.length === 1
        ? "0"
        : await dialog((done) => {
            const items = texts.map((text, i) => ({
              value: String(i),
              label: `${i + 1}. ${text.replace(/\s+/g, " ")}`,
            }));
            const list = new SelectList(items, 5, getSelectListTheme(), {
              truncatePrimary: ({ text, maxWidth }) => truncateToWidth(text, maxWidth),
            });
            list.onSelect = (item) => done(item.value);
            list.onCancel = done;
            return list;
          });
    if (choice === undefined) return;
    const index = Number(choice);
    const message = messages[index];
    const content = message?.content;
    const part = Array.isArray(content) ? content.find((c) => c.type === "text") : undefined;
    if (!part || part.text !== texts[index]) return ctx.ui.notify("Follow-up is no longer available.", "warning");
    const value = await dialog((done) => new ExtensionEditorComponent(tui, keys, "", part.text, done, done));
    if (value === undefined) return;
    // Match by identity, even when two queued prompts have identical text.
    const current = users().indexOf(message);
    const display = session["_followUpMessages"];
    if (current < 0 || display[current] !== part.text) return ctx.ui.notify("Follow-up already sent.", "warning");
    if (value.trim()) {
      part.text = display[current] = value.trim();
    } else {
      queue.messages.splice(queue.messages.indexOf(message), 1);
      display.splice(current, 1);
    }
    session["_emitQueueUpdate"]();
  }

  return {
    followUpNext: () => queue.messages.length > 0 && session.agent.peekQueuedMessages()[0] === queue.messages[0],
    edit: () => (session.getFollowUpMessages().length ? edit() : undefined),
    dispose() {
      if (pending instanceof Container && add) pending.addChild = add;
      if (session.agent.followUpMode === "one-at-a-time") session.agent.followUpMode = previous;
    },
  };
}
