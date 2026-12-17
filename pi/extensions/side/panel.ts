import { getMarkdownTheme, getSelectListTheme, keyText, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Editor, getKeybindings, isKeyRelease, Markdown, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type TUI } from "@earendil-works/pi-tui";
import { createSideAgent } from "./agent.ts";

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
type Target = { x: number; y: number; width: number; run: () => void };

export function panel(tui: TUI, theme: Theme, pi: ExtensionAPI, ctx: ExtensionContext,
  tabs: Tab[], previous: Tab | undefined, question: string, actions: {
    select(tab?: Tab): void;
    pin(tab: Tab): string | undefined;
    update(tab: Tab): void;
    done(): void;
    dispose(): void;
  }): Component & { dispose(): void } {
  const border = (s: string) => theme.fg("border", s);
  const key = (s: string) => theme.fg("accent", s);
  const dim = (s: string) => theme.fg("dim", s);
  const selected = (s: string) => theme.bg("selectedBg", theme.bold(theme.fg("text", s)));
  const targets: Target[] = [];
  let replies = new WeakMap<Turn, Markdown>();
  let active: Tab;
  let menu: Action[] = [], index = 0, notice = "";
  let bottom = 0, page = 1;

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
    const tab: Tab = { title: "Side", editor, ask: createSideAgent(ctx, pi), turns: [], shared: 0 };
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
    active.running?.abort();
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
      const max = Math.min(22, width - 17 - suffix.length);
      return ` ${truncateToWidth(label(tab), max)} ${suffix}`;
    });
    let first = tabs.indexOf(active), last = first;
    let free = width - 9 - visibleWidth(titles[first]);
    while (first > 0 || last < tabs.length - 1) {
      const next = first > 0 ? first - 1 : last + 1;
      const cost = visibleWidth(titles[next]) + 2;
      if (free < cost + (last - first + 2 < tabs.length ? 5 : 0)) break;
      free -= cost;
      first = Math.min(first, next);
      last = Math.max(last, next);
    }
    let row = border("╭");
    for (let i = first; i <= last; i++) {
      row += border("──");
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
    const x = width - 6 - more.length;
    if (hidden) targets.push({ x, y: 0, width: more.length, run: picker });
    targets.push({ x: width - 6, y: 0, width: 3, run: create });
    return row + border("─".repeat(Math.max(0, x - visibleWidth(row)))) + dim(more) + key(" + ") + border("──╮");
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
        target?.run();
      }
      return { handled: true };
    },
    render(width) {
      targets.length = 0;
      const height = Math.min(tui.terminal.rows - 2, Math.round(tui.terminal.rows * .8));
      const cancel = keyText("tui.select.cancel").split("/")[0].replace(/^escape$/, "esc");
      if (width < 20 || height < 7) return [truncateToWidth(`Resize · ${cancel} hide`, width)];
      const pad = width < 44 ? 2 : 3;
      const room = width - 2 * pad;
      const inset = " ".repeat(pad - 1);
      const line = (text = "", right = "") => {
        const space = room - visibleWidth(right);
        const left = visibleWidth(text) > space ? truncateToWidth(text, space) : text;
        return border("│") + inset + left + " ".repeat(space - visibleWidth(left)) + right + inset + border("│");
      };
      const rows = [header(width)];
      const end = border("╰" + "─".repeat(width - 2) + "╯");
      if (menu.length) {
        const count = Math.min(menu.length, height - 5);
        const start = Math.min(Math.max(0, index - Math.floor(count / 2)), menu.length - count);
        rows.push(line());
        menu.slice(start, start + count).forEach((action, i) => {
          targets.push({ x: pad, y: rows.length, width: room, run() { menu = []; action.run(); } });
          const name = ` ${truncateToWidth(action.label, room - 2)} `;
          rows.push(line(start + i === index ? selected(name) : name));
        });
        while (rows.length < height - 2) rows.push(line());
        const back = key(cancel) + dim(" back");
        const up = keyText("tui.select.up"), down = keyText("tui.select.down");
        const move = up === "up" && down === "down" ? "↑↓" : `${up}/${down}`;
        const confirm = keyText("tui.select.confirm").replace(/^enter$/, "↵");
        targets.push({ x: pad, y: rows.length, width: visibleWidth(back), run() { menu = []; } });
        return [...rows, line(back + dim(`    ${move} select    ${confirm} open`)), end];
      }
      const action = extra();
      const button = action ? key(action.label) : key("↵");
      const inputWidth = room - visibleWidth(button) - 3;
      const editor = active.editor;
      editor.focused = true;
      let input = editor.render(inputWidth).slice(1, -1);
      if (!editor.getText()) {
        const hint = active.turns.length || active.running ? "Ask a follow-up…" : "Ask a side question…";
        input[0] = CURSOR_MARKER + theme.inverse(" ") + dim(truncateToWidth(hint, inputWidth - 1));
      }
      const error = notice ? wrapTextWithAnsi(theme.fg("warning", notice), room).slice(0, height - 6) : [];
      // A warning replaces the lower divider. Reserve one row each for history and input.
      const available = height - 4 - Math.max(1, error.length);
      const limit = available - 1;
      if (input.length > limit) {
        const start = Math.max(0, input.findIndex(line => line.includes(CURSOR_MARKER)) - limit + 1);
        input = input.slice(start, start + limit);
      }
      page = available - input.length;
      const body = history(room);
      bottom = Math.max(0, body.length - page);
      const top = Math.min(active.scroll ?? bottom, bottom);
      for (let i = 0; i < page; i++) rows.push(line(body[top + i]));
      const position = bottom ? ` ${top + 1}–${top + page}/${body.length} ` : "";
      const rule = (suffix = "") => line(theme.fg("borderMuted", "─".repeat(Math.max(0, room - suffix.length)) + suffix));
      rows.push(rule(position));
      targets.push({ x: width - pad - visibleWidth(button), y: rows.length, width: visibleWidth(button),
        run: action?.run ?? (() => editor.handleInput("\r")) });
      input.forEach((s, i) => rows.push(line((i ? "  " : key("› ")) + s, i ? "" : button)));
      if (error.length) rows.push(...error.map(s => line(s)));
      else rows.push(rule());
      const compact = room < 44;
      const hide = key(cancel) + dim(compact ? "" : " hide");
      const chats = key("alt+t") + dim(compact ? "" : " chats");
      const label = active.pinned ? "Unpin" : "Pin";
      const share = active.shared < active.turns.length ?
        key("alt+a") + dim(room < 24 ? "" : ` ${label}${compact ? "" : " context"}`) : "";
      targets.push({ x: pad, y: rows.length, width: visibleWidth(hide), run: actions.done },
        { x: pad + visibleWidth(hide) + 2, y: rows.length, width: visibleWidth(chats), run: picker },
        { x: width - pad - visibleWidth(share), y: rows.length, width: visibleWidth(share), run: pin });
      return [...rows, line(hide + "  " + chats, share), end];
    },
  };
}
