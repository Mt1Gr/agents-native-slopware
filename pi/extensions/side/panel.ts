import { getMarkdownTheme, getSelectListTheme, keyText, type Theme } from "@earendil-works/pi-coding-agent";
import {
  type Component,
  CURSOR_MARKER,
  Editor,
  getKeybindings,
  isKeyRelease,
  Markdown,
  matchesKey,
  stripTerminalSequences,
  type TUI,
  type TuiMouseEvent,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { withoutCursor } from "../../tui/text.ts";
import type { createSideAgent, watchMain } from "./agent.ts";

// biome-ignore lint/suspicious/noControlCharactersInRegex: Remove terminal controls while preserving newlines.
export const clean = (s: string) => stripTerminalSequences(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, " ");
type Turn = { question: string; answer: string };
export type Chat = {
  editor: Editor;
  ask: ReturnType<typeof createSideAgent>;
  turns: Turn[];
  current?: Turn;
  running?: AbortController;
  error?: string;
  shared: number;
  pending?: { id: string; end: number };
  scroll?: number;
};

type Action = { label: string; run: () => void };
type Target = { x: number; y: number; width: number; run: (event: TuiMouseEvent) => void };

export function panel(
  tui: TUI,
  theme: Theme,
  previous: Chat | undefined,
  question: string,
  actions: {
    calls: ReturnType<typeof watchMain>;
    isIdle(): boolean;
    createAgent(): Chat["ask"];
    discard(chat: Chat): void;
    select(chat: Chat): void;
    append(chat: Chat): string | undefined;
    promote(chat: Chat): void;
    update(): void;
    done(): void;
    dispose(): void;
  },
): Component & { focused: boolean; dispose(): void } {
  const border = (s: string) => theme.fg("borderMuted", s);
  const key = (s: string) => theme.fg("accent", s);
  const dim = (s: string) => theme.fg("dim", s);
  const selected = (s: string) => theme.bg("selectedBg", theme.bold(theme.fg("text", s)));
  const targets: Target[] = [];
  let replies = new WeakMap<Turn, Markdown>();
  let active = previous ?? create();
  let menu: Action[] = [],
    index = 0,
    notice = "";
  let bottom = 0,
    page = 1;
  let tooSmall = false;

  async function send(chat: Chat, question: string) {
    if (!question || chat.running) return;
    const turn = { question, answer: "" };
    chat.current = turn;
    chat.error = chat.scroll = undefined;
    chat.editor.disableSubmit = true;
    const controller = new AbortController();
    chat.running = controller;
    try {
      turn.answer = await chat.ask(question, controller.signal, (text) => {
        turn.answer = text;
        actions.update();
      });
      controller.signal.throwIfAborted();
      chat.turns.push(turn);
      chat.current = undefined;
    } catch (error) {
      chat.error = controller.signal.aborted ? "Stopped" : String(error);
    } finally {
      chat.running = undefined;
      chat.editor.disableSubmit = false;
      actions.update();
    }
  }

  function select(chat: Chat) {
    chat.editor.onSubmit = (text) => void send(chat, text);
    actions.select(chat);
    notice = "";
    menu = [];
  }

  function create(): Chat {
    const editor = new Editor(tui, { borderColor: border, selectList: getSelectListTheme() });
    return { editor, ask: actions.createAgent(), turns: [], shared: 0 };
  }

  function fresh(prompt = "") {
    function replace() {
      actions.discard(active);
      active = create();
      select(active);
      if (prompt) void send(active, prompt);
    }
    if (!active.current && !active.turns.length && !active.editor.getText()) return replace();
    index = 0;
    menu = [
      { label: "Keep chat", run: () => {} },
      { label: "Discard & start new", run: replace },
    ];
  }

  select(active);
  if (question && previous) fresh(question);
  else if (question) void send(active, question);

  function append() {
    if (active.pending || active.shared === active.turns.length) return;
    notice = actions.append(active) ?? "";
    if (!notice) actions.done();
  }

  function promote() {
    if (!active.turns.length || active.running) return;
    if (active.editor.getText()) {
      notice = "Send or clear your draft before opening Pi.";
      return;
    }
    try {
      actions.promote(active);
      actions.done();
    } catch (error) {
      notice = clean(String(error));
    }
  }

  function extra(): Action | undefined {
    if (active.running) return { label: "Stop", run: () => active.running?.abort() };
    if (active.error) return { label: "Retry", run: () => void send(active, active.current!.question) };
  }
  function scroll(delta: number) {
    if (menu.length) index = Math.max(0, Math.min(menu.length - 1, index + delta));
    else {
      const next = Math.min(active.scroll ?? bottom, bottom) + delta;
      active.scroll = next >= bottom ? undefined : Math.max(0, next);
    }
  }

  function activity() {
    const running = [...actions.calls.values()].filter((call) => call.state === "running");
    const call = running.at(-1);
    if (!call) return [dim(actions.isIdle() ? "Main · idle" : "Main · working")];
    const args = call.args as { command?: string; path?: string };
    const detail = args?.command ?? args?.path;
    const title = call.tool === "bash" ? "$" : call.tool;
    const description = detail ? `${title} ${clean(String(detail)).replace(/\s+/g, " ")}` : title;
    const output = clean(call.output ?? "")
      .trim()
      .split("\n")
      .at(-1);
    return [
      key("Main") + dim(` · running${running.length > 1 ? ` (${running.length})` : ""}`),
      description,
      dim(output?.trim() ?? ""),
    ];
  }

  function history(width: number) {
    const lines: string[] = [];
    for (const turn of active.current ? [...active.turns, active.current] : active.turns) {
      lines.push("");
      const prompt = wrapTextWithAnsi(clean(turn.question), width - 2);
      lines.push(...prompt.map((line, i) => (i ? "  " : key("› ")) + line), "");
      if (turn.answer) {
        let reply = replies.get(turn);
        if (!reply) {
          reply = new Markdown(clean(turn.answer), 0, 0, getMarkdownTheme());
          if (turn !== active.current) replies.set(turn, reply);
        }
        lines.push(...reply.render(width));
      } else if (active.running) lines.push(dim("Thinking…"));
    }
    if (active.error) lines.push(...wrapTextWithAnsi(theme.fg("warning", clean(active.error)), width));
    if (lines.length && page > 1) lines.push("");
    return lines;
  }

  return {
    focused: false,
    dispose() {
      active.editor.onSubmit = undefined;
      actions.dispose();
    },
    invalidate() {
      replies = new WeakMap();
      active.editor.invalidate();
    },
    handleInput(data) {
      if (isKeyRelease(data)) return;
      const keys = getKeybindings();
      if (tooSmall) {
        if (keys.matches(data, "tui.select.cancel")) actions.done();
        return;
      }
      notice = "";
      if (menu.length) {
        if (keys.matches(data, "tui.select.cancel")) menu = [];
        else if (keys.matches(data, "tui.select.up")) index = (index + menu.length - 1) % menu.length;
        else if (keys.matches(data, "tui.select.down")) index = (index + 1) % menu.length;
        else if (keys.matches(data, "tui.select.confirm")) {
          const action = menu[index];
          menu = [];
          action.run();
        }
      } else if (keys.matches(data, "tui.select.cancel")) actions.done();
      else if (matchesKey(data, "alt+n")) fresh();
      else if (matchesKey(data, "alt+a")) append();
      else if (matchesKey(data, "alt+p")) promote();
      else if (matchesKey(data, "alt+s")) extra()?.run();
      else if (keys.matches(data, "tui.select.pageUp") || matchesKey(data, "alt+u")) scroll(-page);
      else if (keys.matches(data, "tui.select.pageDown") || matchesKey(data, "alt+i")) scroll(page);
      else active.editor.handleInput(data);
      tui.requestRender();
    },
    handleMouse(event) {
      if (event.type === "wheel") scroll(event.wheelDelta ?? 0);
      if (event.type === "click" && event.button === "left") {
        const target = targets.find((t) => event.y === t.y && event.x >= t.x && event.x < t.x + t.width);
        tui.setFocus(this);
        target?.run(event);
      }
      return { handled: true };
    },
    render(width) {
      targets.length = 0;
      const height = tui.terminal.rows;
      const cancel = keyText("tui.select.cancel")
        .split("/")[0]
        .replace(/^escape$/, "esc");
      tooSmall = width < 20 || height < 7;
      if (tooSmall)
        return Array.from({ length: height }, (_, i) =>
          truncateToWidth(i === 0 ? `│ ${cancel} hide` : i === 1 ? "│ Resize" : "│", width),
        );
      const pad = width < 44 ? 2 : 3;
      const room = width - 2 * pad + 1;
      const inset = " ".repeat(pad - 1);
      // Match Pi's editor and the widgets and footer below it, including UI Prompt's padded rows.
      const mainWidth = tui.terminal.columns - (tui.mode === "fullscreen" ? width : 0);
      const [editorRows, below, footer] = tui.children.slice(-3).map((c) => c.render(mainWidth).length);
      const tail = Math.max(1, Math.min(below + footer, height - 6));
      const mainTop = height - tail - editorRows;
      const mainBottom = height - tail - 1;
      const rows = [border("│") + inset + theme.bold("Side")];
      const meetsMain = () => rows.length === mainTop || rows.length === mainBottom;
      const line = (text = "", right = "") => {
        const space = room - visibleWidth(right);
        const left = visibleWidth(text) > space ? truncateToWidth(text, space) : text;
        return border(meetsMain() ? "┤" : "│") + inset + left + " ".repeat(space - visibleWidth(left)) + right + inset;
      };
      const rule = (suffix = "") =>
        border((meetsMain() ? "┼" : "├") + "─".repeat(Math.max(0, width - 1 - suffix.length)) + suffix);
      if (menu.length) {
        const count = Math.min(menu.length, height - 5);
        const start = Math.min(Math.max(0, index - Math.floor(count / 2)), menu.length - count);
        rows.push(line());
        menu.slice(start, start + count).forEach((action, i) => {
          targets.push({
            x: pad,
            y: rows.length,
            width: room,
            run() {
              menu = [];
              action.run();
            },
          });
          const name = ` ${truncateToWidth(action.label, room - 2)} `;
          rows.push(line(start + i === index ? selected(name) : name));
        });
        while (rows.length < height - 1) rows.push(line());
        const back = key(cancel) + dim(" back");
        const up = keyText("tui.select.up"),
          down = keyText("tui.select.down");
        const move = up === "up" && down === "down" ? "↑↓" : `${up}/${down}`;
        const confirm = keyText("tui.select.confirm").replace(/^enter$/, "↵");
        targets.push({
          x: pad,
          y: rows.length,
          width: visibleWidth(back),
          run() {
            menu = [];
          },
        });
        return [
          ...rows,
          line(back + dim(room < 32 ? `  ${move}  ${confirm} open` : `    ${move} select    ${confirm} open`)),
        ];
      }
      const action = extra();
      const button = action ? key((room >= 29 ? "alt+s " : "") + action.label) : key("↵");
      const inputWidth = room - visibleWidth(button) - 3;
      const editor = active.editor;
      const focused = this.focused;
      // Keep the marker for clipping even when the main editor owns the cursor.
      editor.focused = true;
      let input = editor.render(inputWidth).slice(1, -1);
      if (!editor.getText()) {
        const hint =
          active.turns.length || active.running
            ? "Ask a follow-up…"
            : inputWidth < 21
              ? "Ask a question…"
              : "Ask a side question…";
        input[0] = (focused ? CURSOR_MARKER + theme.inverse(" ") : " ") + dim(truncateToWidth(hint, inputWidth - 1));
      }
      const available = height - tail - 3;
      const error = notice ? wrapTextWithAnsi(theme.fg("warning", notice), room).slice(0, available - 2) : [];
      const limit = available - error.length - 1;
      const start = Math.max(0, input.findIndex((line) => line.includes(CURSOR_MARKER)) - limit + 1);
      input = input.slice(start, start + limit);
      const inputRows = Math.min(limit, Math.max(input.length, editorRows - 2));
      const remaining = available - inputRows - error.length;
      if (remaining >= 6) {
        rows.push(line());
        for (const text of activity()) rows.push(line(text));
        rows.push(rule());
      }
      page = remaining - (rows.length - 1);
      const body = history(room);
      bottom = Math.max(0, body.length - page);
      const top = Math.min(active.scroll ?? bottom, bottom);
      for (let i = 0; i < page; i++) rows.push(line(body[top + i]));
      const position = bottom ? ` ${top + 1}–${top + page}/${body.length} ` : "";
      for (const message of error) rows.push(line(message));
      rows.push(rule(position));
      targets.push({
        x: pad + room - visibleWidth(button),
        y: rows.length,
        width: visibleWidth(button),
        run: action?.run ?? (() => editor.handleInput("\r")),
      });
      input.forEach((s, i) => {
        const x = pad + 2;
        targets.push({
          x,
          y: rows.length,
          width: inputWidth,
          run: (event) =>
            editor.handleMouse({
              ...event,
              x: event.x - x,
              y: start + i + 1,
              width: inputWidth,
            }),
        });
        const prefix = i ? "  " : focused ? key("› ") : dim("› ");
        rows.push(line(prefix + (focused ? s : withoutCursor(s)), i ? "" : button));
      });
      while (rows.length < mainBottom) rows.push(line());
      rows.push(rule());
      while (rows.length < height - 1) rows.push(line());
      const shortcuts = [
        { shortcut: cancel, label: "hide", run: actions.done },
        { shortcut: "alt+n", label: "New", run: () => fresh() },
      ];
      if (!active.pending && active.shared < active.turns.length)
        shortcuts.push({ shortcut: "alt+a", label: "Append", run: append });
      if (active.turns.length && !active.running) shortcuts.push({ shortcut: "alt+p", label: "Pi", run: promote });
      const full = shortcuts.reduce((n, item) => n + visibleWidth(item.shortcut + item.label) + 3, -2);
      const compact = shortcuts.map((item) => item.shortcut).join(" ");
      if (visibleWidth(compact) > room) shortcuts.shift();
      const gap = full > room ? " " : "  ";
      let footerText = "";
      for (const { shortcut, label, run } of shortcuts) {
        if (footerText) footerText += gap;
        const text = key(shortcut) + (full <= room ? dim(` ${label}`) : "");
        targets.push({ x: pad + visibleWidth(footerText), y: rows.length, width: visibleWidth(text), run });
        footerText += text;
      }
      return [...rows, line(footerText)];
    },
  };
}
