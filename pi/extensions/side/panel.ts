import { getMarkdownTheme, getSelectListTheme, keyText, type Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Editor, getKeybindings, isKeyRelease, Markdown, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { withoutCursor } from "../../tui/text.ts";
import type { createSideAgent, watchMain } from "./agent.ts";

export const clean = (s: string) => stripTerminalSequences(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, " ");
type Turn = { question: string; answer: string };
export type Tab = {
  title: string;
  editor: Editor;
  ask: ReturnType<typeof createSideAgent>;
  turns: Turn[];
  current?: Turn;
  running?: AbortController;
  error?: string;
  unread?: boolean;
  shared: number;
  pinned?: number;
  submitted?: { end: number; reference: string };
  scroll?: number;
};

type Action = { label: string; run: () => void };
type Target = { x: number; y: number; width: number; run: (event: TuiMouseEvent) => void };

export function panel(tui: TUI, theme: Theme,
  tabs: Tab[], previous: Tab | undefined, question: string, actions: {
    calls: ReturnType<typeof watchMain>;
    isIdle(): boolean;
    createAgent(): Tab["ask"];
    discard(tab: Tab): void;
    select(tab?: Tab): void;
    pin(tab: Tab): string | undefined;
    update(tab: Tab): void;
    done(): void;
    dispose(): void;
  }): Component & { focused: boolean; dispose(): void } {
  const border = (s: string) => theme.fg("borderMuted", s);
  const key = (s: string) => theme.fg("accent", s);
  const dim = (s: string) => theme.fg("dim", s);
  const selected = (s: string) => theme.bg("selectedBg", theme.bold(theme.fg("text", s)));
  const targets: Target[] = [];
  let replies = new WeakMap<Turn, Markdown>();
  let active: Tab;
  let menu: Action[] = [], index = 0, notice = "";
  let bottom = 0, page = 1;
  let tooSmall = false;

  async function send(tab: Tab, question: string) {
    if (!question || tab.running) return;
    if (!tab.turns.length) tab.title = truncateToWidth(clean(question).replace(/\s+/g, " "), 22);
    const turn = { question, answer: "" };
    tab.current = turn;
    tab.error = tab.scroll = undefined;
    tab.editor.disableSubmit = true;
    const controller = tab.running = new AbortController();
    try {
      turn.answer = await tab.ask(question, controller.signal, text => {
        turn.answer = text;
        actions.update(tab);
      });
      controller.signal.throwIfAborted();
      tab.turns.push(turn);
      tab.current = undefined;
    } catch (error) {
      tab.error = controller.signal.aborted ? "Stopped" : String(error);
    } finally {
      tab.running = undefined;
      tab.editor.disableSubmit = false;
      actions.update(tab);
    }
  }

  function select(tab: Tab) {
    active = tab;
    active.unread = false;
    tab.editor.onSubmit = text => void send(tab, text);
    actions.select(tab);
    notice = "";
    menu = [];
  }

  function create() {
    const editor = new Editor(tui, { borderColor: border, selectList: getSelectListTheme() });
    const tab: Tab = { title: "Side", editor, ask: actions.createAgent(), turns: [], shared: 0 };
    tabs.push(tab);
    select(tab);
    return tab;
  }

  if (previous && !question) select(previous);
  else if (question) void send(create(), question);
  else create();

  function pin() {
    if (active.shared === active.turns.length) return;
    notice = actions.pin(active) ?? "";
    if (!notice) actions.done();
  }

  function close() {
    actions.discard(active);
    const i = tabs.indexOf(active);
    tabs.splice(i, 1);
    if (tabs.length) select(tabs[Math.min(i, tabs.length - 1)]);
    else {
      actions.select();
      actions.done();
    }
  }

  function requestClose() {
    if (active.running || active.editor.getText() || active.current || active.shared < active.turns.length) {
      menu = [{ label: "Keep chat", run: () => select(active) }, { label: "Discard chat", run: close }];
      index = 0;
    } else close();
  }

  function extra(): Action | undefined {
    if (active.running) return { label: "Stop", run: () => active.running?.abort() };
    if (active.error) return { label: "Retry", run: () => void send(active, active.current!.question) };
  }
  const label = (tab: Tab) => (tab.running ? "… " : tab.error ? "! " : tab.unread ? "● " : "") + tab.title;
  function picker() {
    index = tabs.indexOf(active);
    menu = tabs.map(tab => ({ label: label(tab), run: () => select(tab) }));
    menu.push({ label: "+ New chat", run: create });
    const action = extra();
    if (action) menu.push(action);
    if (!active.pinned) menu.push({ label: "Close chat", run: requestClose });
  }
  function scroll(delta: number) {
    if (menu.length) index = Math.max(0, Math.min(menu.length - 1, index + delta));
    else {
      const next = Math.min(active.scroll ?? bottom, bottom) + delta;
      active.scroll = next >= bottom ? undefined : Math.max(0, next);
    }
  }

  function header(width: number) {
    const closeButton = active.pinned ? "" : "× ";
    const titles = tabs.map(tab => {
      const suffix = tab === active ? closeButton : "";
      const max = Math.min(22, width - (tabs.length > 1 ? 13 : 8) - suffix.length);
      return ` ${truncateToWidth(label(tab), max)} ${suffix}`;
    });
    let first = tabs.indexOf(active), last = first;
    let free = width - 6 - visibleWidth(titles[first]);
    while (first > 0 || last < tabs.length - 1) {
      const next = first > 0 ? first - 1 : last + 1;
      const cost = visibleWidth(titles[next]) + 2;
      if (free < cost + (last - first + 2 < tabs.length ? 5 : 0)) break;
      free -= cost;
      first = Math.min(first, next);
      last = Math.max(last, next);
    }
    let row = border("│");
    for (let i = first; i <= last; i++) {
      row += i === first ? " " : "  ";
      const tab = tabs[i];
      const x = visibleWidth(row);
      const buttonWidth = tab === active ? closeButton.length : 0;
      const width = visibleWidth(titles[i]) - buttonWidth;
      targets.push({ x, y: 0, width, run: () => select(tab) });
      if (buttonWidth) targets.push({ x: x + width, y: 0, width: buttonWidth, run: requestClose });
      row += tab === active ? selected(titles[i]) : theme.fg("muted", titles[i]);
    }
    const hidden = tabs.length - (last - first + 1);
    const more = hidden ? ` +${hidden} ` : "";
    const x = width - 4 - more.length;
    if (hidden) targets.push({ x, y: 0, width: more.length, run: picker });
    targets.push({ x: width - 4, y: 0, width: 3, run: create });
    return row + " ".repeat(Math.max(0, x - visibleWidth(row))) + dim(more) + key(" +  ");
  }

  function activity() {
    const running = [...actions.calls.values()].filter(call => call.state === "running");
    const call = running.at(-1);
    if (!call) return [dim(actions.isIdle() ? "Main · idle" : "Main · working")];
    const args = call.args as { command?: string; path?: string };
    const detail = args?.command ?? args?.path;
    const title = call.tool === "bash" ? "$" : call.tool;
    const description = detail ? `${title} ${clean(String(detail)).replace(/\s+/g, " ")}` : title;
    const output = clean(call.output ?? "").trim().split("\n").at(-1);
    return [key("Main") + dim(` · running${running.length > 1 ? ` (${running.length})` : ""}`),
      description, dim(output?.trim() ?? "")];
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
      for (const tab of tabs) tab.editor.onSubmit = undefined;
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
        if (keys.matches(data, "tui.select.cancel") || matchesKey(data, "alt+t")) menu = [];
        else if (keys.matches(data, "tui.select.up")) index = (index + menu.length - 1) % menu.length;
        else if (keys.matches(data, "tui.select.down")) index = (index + 1) % menu.length;
        else if (keys.matches(data, "tui.select.confirm")) {
          const action = menu[index];
          menu = [];
          action.run();
        }
      } else if (keys.matches(data, "tui.select.cancel")) actions.done();
      else if (matchesKey(data, "alt+t")) picker();
      else if (matchesKey(data, "alt+a")) pin();
      else if (keys.matches(data, "tui.select.pageUp") || matchesKey(data, "alt+u")) scroll(-page);
      else if (keys.matches(data, "tui.select.pageDown") || matchesKey(data, "alt+i")) scroll(page);
      else active.editor.handleInput(data);
      tui.requestRender();
    },
    handleMouse(event) {
      if (event.type === "wheel") scroll(event.wheelDelta ?? 0);
      if (event.type === "click" && event.button === "left") {
        const target = targets.find(t => event.y === t.y && event.x >= t.x && event.x < t.x + t.width);
        tui.setFocus(this);
        target?.run(event);
      }
      return { handled: true };
    },
    render(width) {
      targets.length = 0;
      const height = tui.terminal.rows;
      const cancel = keyText("tui.select.cancel").split("/")[0].replace(/^escape$/, "esc");
      tooSmall = width < 20 || height < 7;
      if (tooSmall) return Array.from({ length: height }, (_, i) =>
        truncateToWidth(i === 0 ? `│ ${cancel} hide` : i === 1 ? "│ Resize" : "│", width));
      const pad = width < 44 ? 2 : 3;
      const room = width - 2 * pad + 1;
      const inset = " ".repeat(pad - 1);
      // Match Pi's editor and the widgets and footer below it, including UI Prompt's padded rows.
      const mainWidth = tui.terminal.columns - (tui.mode === "fullscreen" ? width : 0);
      const [editorRows, below, footer] = tui.children.slice(-3).map(c => c.render(mainWidth).length);
      const tail = Math.max(1, Math.min(below + footer, height - 6));
      const mainTop = height - tail - editorRows;
      const mainBottom = height - tail - 1;
      const rows = [header(width)];
      const meetsMain = () => rows.length === mainTop || rows.length === mainBottom;
      const line = (text = "", right = "") => {
        const space = room - visibleWidth(right);
        const left = visibleWidth(text) > space ? truncateToWidth(text, space) : text;
        return border(meetsMain() ? "┤" : "│") + inset + left + " ".repeat(space - visibleWidth(left)) + right + inset;
      };
      const rule = (suffix = "") => border((meetsMain() ? "┼" : "├") + "─".repeat(Math.max(0, width - 1 - suffix.length)) + suffix);
      if (menu.length) {
        const count = Math.min(menu.length, height - 5);
        const start = Math.min(Math.max(0, index - Math.floor(count / 2)), menu.length - count);
        rows.push(line());
        menu.slice(start, start + count).forEach((action, i) => {
          targets.push({ x: pad, y: rows.length, width: room, run() { menu = []; action.run(); } });
          const name = ` ${truncateToWidth(action.label, room - 2)} `;
          rows.push(line(start + i === index ? selected(name) : name));
        });
        while (rows.length < height - 1) rows.push(line());
        const back = key(cancel) + dim(" back");
        const up = keyText("tui.select.up"), down = keyText("tui.select.down");
        const move = up === "up" && down === "down" ? "↑↓" : `${up}/${down}`;
        const confirm = keyText("tui.select.confirm").replace(/^enter$/, "↵");
        targets.push({ x: pad, y: rows.length, width: visibleWidth(back), run() { menu = []; } });
        return [...rows, line(back + dim(room < 32 ? `  ${move}  ${confirm} open` : `    ${move} select    ${confirm} open`))];
      }
      const action = extra();
      const button = action ? key(action.label) : key("↵");
      const inputWidth = room - visibleWidth(button) - 3;
      const editor = active.editor;
      const focused = this.focused;
      // Keep the marker for clipping even when the main editor owns the cursor.
      editor.focused = true;
      let input = editor.render(inputWidth).slice(1, -1);
      if (!editor.getText()) {
        const hint = active.turns.length || active.running ? "Ask a follow-up…" : inputWidth < 21 ? "Ask a question…" : "Ask a side question…";
        input[0] = (focused ? CURSOR_MARKER + theme.inverse(" ") : " ") + dim(truncateToWidth(hint, inputWidth - 1));
      }
      const available = height - tail - 3;
      const error = notice ? wrapTextWithAnsi(theme.fg("warning", notice), room).slice(0, available - 2) : [];
      const limit = available - error.length - 1;
      const start = Math.max(0, input.findIndex(line => line.includes(CURSOR_MARKER)) - limit + 1);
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
      targets.push({ x: pad + room - visibleWidth(button), y: rows.length, width: visibleWidth(button),
        run: action?.run ?? (() => editor.handleInput("\r")) });
      input.forEach((s, i) => {
        const x = pad + 2;
        targets.push({ x, y: rows.length, width: inputWidth, run: event => editor.handleMouse({
          ...event, x: event.x - x, y: start + i + 1, width: inputWidth,
        }) });
        const prefix = i ? "  " : focused ? key("› ") : dim("› ");
        rows.push(line(prefix + (focused ? s : withoutCursor(s)), i ? "" : button));
      });
      while (rows.length < mainBottom) rows.push(line());
      rows.push(rule());
      while (rows.length < height - 1) rows.push(line());
      const compact = room < 40;
      const hide = key(cancel) + dim(compact ? "" : " hide");
      const chats = key("alt+t") + dim(compact ? "" : " chats");
      const label = active.pinned ? "Unpin" : "Pin";
      const share = active.shared < active.turns.length ?
        key("alt+a") + dim(room < 23 ? "" : ` ${label}${compact ? "" : " context"}`) : "";
      targets.push({ x: pad, y: rows.length, width: visibleWidth(hide), run: actions.done },
        { x: pad + visibleWidth(hide) + 2, y: rows.length, width: visibleWidth(chats), run: picker },
        { x: pad + room - visibleWidth(share), y: rows.length, width: visibleWidth(share), run: pin });
      return [...rows, line(hide + "  " + chats, share)];
    },
  };
}
