import { randomUUID } from "node:crypto";
import { getCurrentSystemMessage } from "@earendil-works/pi-ai";
import { type ExtensionAPI, type ExtensionContext, estimateTokens } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  HStack,
  isViewportTUI,
  MouseRegion,
  type OverlayHandle,
  Text,
  type TUI,
} from "@earendil-works/pi-tui";
import { withoutCursor } from "../../tui/text.ts";
import { createSideAgent, watchMain } from "./agent.ts";
import { openPane } from "./pane.ts";
import { type Chat, clean, panel } from "./panel.ts";
import { reference } from "./reference.ts";

const drawerWidth = (width: number) => Math.max(1, Math.floor(width / 3));

// Immediately after compaction, Pi has no fresh provider usage for the retained context.
function projectedTokens(ctx: ExtensionContext) {
  const { messages } = ctx.sessionManager.buildSessionProjection();
  const system = getCurrentSystemMessage(messages);
  let tokens = system ? estimateTokens(system) : 0;
  for (const message of messages) if (message.role !== "system") tokens += estimateTokens(message);
  return tokens;
}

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
  const restore = tui.children.map((child) => {
    const render = child.render;
    child.render = (width) => {
      const lines = render.call(child, Math.max(1, width - drawerWidth(width)));
      if (child !== document || lines.length >= tui.terminal.rows) return lines;
      const gap = tui.terminal.rows - lines.length - dock.reduce((n, part) => n + part.render(width).length, 0);
      return gap > 0 ? [...lines, ...Array(gap).fill("")] : lines;
    };
    return () => {
      child.render = render;
    };
  });
  return () => {
    for (const undo of restore) undo();
  };
}

export default function side(pi: ExtensionAPI) {
  let active: Chat | undefined;
  let hide: (() => void) | undefined;
  let refresh: (() => void) | undefined;
  const calls = watchMain(pi, () => refresh?.());
  let compacting = false;
  pi.on("session_before_compact", () => {
    compacting = true;
  });
  pi.on("session_compact", () => {
    compacting = false;
  });
  pi.on("session_compact_failed", () => {
    compacting = false;
  });

  const closing = new Set<Promise<void>>();
  function discard(chat: Chat, ctx: ExtensionContext) {
    chat.running?.abort();
    const cleanup = chat.ask
      .dispose()
      .catch((error) => ctx.ui.notify(`Side cleanup failed: ${error}`, "warning"))
      .finally(() => closing.delete(cleanup));
    closing.add(cleanup);
  }

  async function reset(_: unknown, ctx: ExtensionContext) {
    hide?.();
    compacting = false;
    if (active) discard(active, ctx);
    active = undefined;
    await Promise.all(closing);
  }
  pi.on("session_shutdown", reset);
  pi.on("session_tree", reset);

  pi.registerMessageRenderer<{ title: string }>("side", (message, options, theme) => {
    if (typeof message.content !== "string" || !message.details) return;
    const text = new Text("", options.outputPad, 0);
    let expanded = options.expanded;
    const title = clean(message.details.title);
    const content = clean(message.content);
    function render() {
      text.setText(theme.fg("accent", expanded ? "▾ Side  " : "▸ Side  ") + title + (expanded ? `\n${content}` : ""));
    }
    render();
    return new MouseRegion(text, (event) => {
      if (event.button !== "left" || event.y !== 0) return;
      if (event.type === "press") return { handled: true };
      if (event.type !== "click") return;
      expanded = !expanded;
      render();
      return { handled: true, render: true };
    });
  });

  // sendMessage returns void. Pi writes immediately when idle, or after the current turn's tools.
  function checkAppend(ctx: ExtensionContext) {
    const pending = active?.pending;
    if (!active || !pending) return;
    const written = ctx.sessionManager
      .getBranch()
      .some(
        (entry) =>
          entry.type === "custom_message" &&
          entry.customType === "side" &&
          (entry.details as { id?: string })?.id === pending.id,
      );
    if (!written && !ctx.isIdle()) return;
    active.pending = undefined;
    if (written) active.shared = pending.end;
    refresh?.();
    if (!written) return "Could not append to main. Retry with Alt+A.";
  }
  pi.on("turn_start", (_, ctx) => {
    checkAppend(ctx);
  });
  pi.on("agent_settled", (_, ctx) => {
    const warning = checkAppend(ctx);
    if (warning) ctx.ui.notify(warning, "warning");
  });

  function append(chat: Chat, ctx: ExtensionContext) {
    if (compacting) return "Wait for compaction to finish before appending.";
    const content = reference(chat);
    const usage = ctx.getContextUsage();
    if (
      usage &&
      estimateTokens({ role: "user", content, timestamp: Date.now() }) >
        usage.contextWindow - (usage.tokens ?? projectedTokens(ctx))
    ) {
      return "Not enough room in main. Run /compact there, then retry.";
    }
    const title = chat.turns[chat.shared].question.replace(/\s+/g, " ").slice(0, 80);
    const id = randomUUID();
    pi.sendMessage({ customType: "side", content, display: true, details: { title, id } }, { triggerTurn: false });
    chat.pending = { id, end: chat.turns.length };
    return checkAppend(ctx);
  }

  function open(args: string, ctx: ExtensionContext) {
    if (ctx.mode !== "tui" || hide) return;
    if (!ctx.model) return ctx.ui.notify("Select a model before opening /side.", "warning");
    checkAppend(ctx);
    let terminal: TUI["terminal"];
    let main: Component | null;
    let restoreEditor: (() => void) | undefined;
    function onHandle(drawer: OverlayHandle) {
      const editor = main;
      if (!editor?.handleMouse) return;
      const { handleMouse, render } = editor;
      editor.handleMouse = (event) => {
        const result = handleMouse.call(editor, event);
        // Otherwise Pi restores the overlay on the first keystroke after the click.
        if (result?.focus && drawer.isFocused()) drawer.unfocus();
        return result;
      };
      editor.render = (width) => {
        const rows = render.call(editor, width);
        return drawer.isFocused() ? rows.map(withoutCursor) : rows;
      };
      restoreEditor = () => {
        editor.handleMouse = handleMouse;
        editor.render = render;
      };
    }
    // Let Pi accept main prompts while the drawer stays open.
    void ctx.ui
      .custom<void>(
        (ui, theme, _keys, done) => {
          const tui = ui as DrawerHost;
          terminal = tui.terminal;
          const restore = reserveDrawer(tui);
          main = tui.getFocusedComponent();
          hide = done;
          refresh = () => tui.requestRender();
          return panel(tui, theme, active, args.trim(), {
            calls,
            discard: (chat) => discard(chat, ctx),
            isIdle: () => ctx.isIdle(),
            createAgent: () => createSideAgent(ctx, pi, calls),
            select(chat) {
              active = chat;
            },
            append: (chat) => append(chat, ctx),
            promote(chat) {
              const saved = chat.ask.save();
              discard(chat, ctx);
              active = undefined;
              const file = saved.getSessionFile()!;
              const resume = `Side saved. Resume with:\npi --session '${file.replaceAll("'", "'\\''")}'`;
              void openPane(ctx.cwd, file)
                .then((opened) => {
                  if (!opened) ctx.ui.notify(resume, "info");
                })
                .catch((error) => ctx.ui.notify(`${resume}\n${clean(String(error))}`, "warning"));
            },
            update() {
              refresh?.();
            },
            done,
            dispose() {
              restoreEditor?.();
              restore();
              hide = refresh = undefined;
            },
          });
        },
        {
          overlay: true,
          onHandle,
          overlayOptions: {
            anchor: "top-right",
            get width() {
              return drawerWidth(terminal.columns);
            },
          },
        },
      )
      .catch((error) => ctx.ui.notify(String(error), "error"));
  }

  pi.registerCommand("side", {
    description: "Open Side or ask /side <question>",
    async handler(args, ctx) {
      open(args, ctx);
    },
  });
}
