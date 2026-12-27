import { keyText, type Theme } from "@earendil-works/pi-coding-agent";
import {
  type Editor,
  fuzzyFilter,
  getKeybindings,
  getSelectPageIndex,
  Input,
  matchesKey,
  type TUI,
  type TuiAltScreen,
  type TuiMainScreen,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { type Exchange, savedExchange, type Thread } from "./exchange.ts";

function age(modified: number) {
  const minutes = Math.floor((Date.now() - modified) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  const days = Math.floor(minutes / 1440);
  return days < 7 ? `${days}d` : `${Math.floor(days / 7)}w`;
}

function column(text: string, width: number) {
  const clipped = truncateToWidth(text, width, "…");
  return clipped + " ".repeat(width - visibleWidth(clipped));
}

function preview(exchange: Exchange, width: number, height: number, theme: Theme, writing = false) {
  const { question, answer } = exchange;
  if (!question && !answer) return [theme.fg("muted", "No messages yet")];
  const response = answer || (writing ? "…" : "No reply yet");
  if (height < 5) {
    const reply = wrapTextWithAnsi(response, width - 3).slice(-Math.max(1, height - 1));
    const lines = height > 1 ? [theme.fg("accent", "You ") + question] : [];
    return [...lines, theme.fg("accent", "Pi ") + reply[0], ...reply.slice(1).map((row) => "   " + row)];
  }
  const prompt = wrapTextWithAnsi(question || "Earlier prompt unavailable", width);
  const limit = Math.max(1, Math.floor(height / 3));
  if (prompt.length > limit) prompt[limit - 1] = truncateToWidth(prompt[limit - 1], width - 1, "") + "…";
  const lines = [
    theme.fg("accent", "You"),
    ...prompt.slice(0, limit),
    "",
    theme.fg("accent", writing ? "Pi · writing" : "Pi"),
  ];
  const reply = wrapTextWithAnsi(response, width);
  return [...lines, ...reply.slice(-Math.max(1, height - lines.length))];
}

type Threads = Map<string, Thread>;

export function openPicker(
  tui: TUI,
  theme: Theme,
  editor: Editor,
  preference: { preview: boolean },
  running: () => Promise<Threads>,
  history: (recent?: { since: number; signal: AbortSignal }) => Promise<Thread[]>,
  select: (thread: Thread) => void,
) {
  const dim = (s: string) => theme.fg("muted", s);
  const accent = (s: string) => theme.fg("accent", s);
  const edge = (s: string) => theme.fg("border", s);
  const search = new Input({ prompt: accent("› "), placeholder: "Search threads", placeholderStyle: dim });
  search.focused = true;
  // Both Pi screen modes composite overlays after resolving the editor cursor.
  // Replace only SGR styling, preserving links and terminal control markers.
  // Pi's TUI proxy wraps methods on every read. Get the active renderer so
  // closing restores the exact method we replaced, even across repeated opens.
  const screen = tui.valueOf() as TuiAltScreen | TuiMainScreen;
  const composite = screen["compositeOverlays"];
  function backdrop(lines: string[], width: number, height: number) {
    const base = lines.slice();
    for (let i = Math.max(0, base.length - height); i < base.length; i++) {
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip ANSI styling from the selected row.
      base[i] = theme.fg("dim", base[i].replace(/\x1b\[[\d;:]*m/g, ""));
    }
    return composite.call(screen, base, width, height);
  }
  screen["compositeOverlays"] = backdrop;
  const today = new Date(Date.now());
  const monday = today.getDay() === 1;
  const since = monday
    ? new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3).getTime()
    : today.getTime() - 86_400_000;
  const emptyRecent = monday ? "No threads since Friday" : "No threads in the last 24h";
  const olderLabel = monday ? "  ↓ Show threads before Friday" : "  ↓ Show threads older than 24h";
  const recentScan = new AbortController();
  let scope: "recent" | "expanding" | "all" = "recent";
  const all: Threads = new Map();
  let matches: Thread[] = [],
    live: Threads = new Map();
  let projectWidth = 0,
    branchWidth = 0;
  let index = 0,
    start = 0,
    page = 1,
    step = 1,
    toggleX = 0,
    listWidth = 0;
  let olderRow = -1;
  let peek = false,
    closed = false;
  let historyStatus = "Loading threads…";
  let timer: NodeJS.Timeout | undefined;
  let saved: { id: string; exchange?: Exchange; error?: boolean } | undefined;
  const wide = () => tui.terminal.columns >= 120;
  function toggle() {
    if (wide()) preference.preview = !preference.preview;
    else peek = !peek;
  }
  function close() {
    if (closed) return;
    closed = true;
    recentScan.abort();
    clearTimeout(timer);
    if (screen["compositeOverlays"] === backdrop) screen["compositeOverlays"] = composite;
    overlay.hide();
  }
  // Measure once across sessions so columns stay put during search and scrolling.
  function add(t: Thread) {
    all.set(t.id, t);
    projectWidth = Math.max(projectWidth, visibleWidth(t.project));
    branchWidth = Math.max(branchWidth, visibleWidth(t.branch || ""));
  }
  function filter(selectedId?: string) {
    const threads = [...all.values()].filter((t) => scope === "all" || t.modified >= since);
    matches = fuzzyFilter(threads, search.getValue(), (t) => `${t.title} ${t.project} ${t.branch || ""} ${t.id}`);
    matches.sort(
      (a, b) =>
        Number(b.modified >= since) - Number(a.modified >= since) || Number(live.has(b.id)) - Number(live.has(a.id)),
    );
    index = selectedId
      ? Math.max(
          0,
          matches.findIndex((t) => t.id === selectedId),
        )
      : 0;
    if (!selectedId) start = 0;
  }
  // Stream updates change the preview in place. Refilter only when membership or titles change.
  async function refresh() {
    const peers = await running();
    if (closed) return;
    let changed = peers.size !== live.size;
    for (const peer of [...peers.values()].sort((a, b) => b.modified - a.modified)) {
      const previous = all.get(peer.id);
      if (previous && peer.title === "New session") peer.title = previous.title;
      if (!live.has(peer.id) || previous?.title !== peer.title || previous.modified >= since !== peer.modified >= since)
        changed = true;
      if (previous) Object.assign(previous, peer);
      else add(peer);
    }
    if (saved && peers.has(saved.id)) saved = undefined;
    live = peers;
    if (changed) filter(matches[index]?.id);
    tui.requestRender();
    timer = setTimeout(refresh, 400);
  }
  // Make open terminals selectable before scanning transcripts and worktrees.
  void refresh().then(() => load(since));
  async function load(cutoff?: number, advance = 0) {
    if (closed || scope !== "recent") return;
    const from = matches[index]?.id;
    const olderOffset = index + advance - matches.length;
    if (!cutoff) {
      recentScan.abort();
      scope = "expanding";
      historyStatus = "Loading older threads…";
    }
    let past: Thread[];
    try {
      past = await history(cutoff ? { since: cutoff, signal: recentScan.signal } : undefined);
    } catch {
      if (closed || (cutoff && scope !== "recent")) return;
      scope = "recent";
      historyStatus = "Could not load history";
      tui.requestRender();
      return;
    }
    if (closed || (cutoff && scope !== "recent")) return;
    for (const t of past) {
      const existing = all.get(t.id);
      if (!existing) add({ ...t });
      else if (existing.title === "New session") existing.title = t.title;
    }
    historyStatus = "";
    if (!cutoff) scope = "all";
    const selected = matches[index]?.id;
    filter(selected);
    if (advance && selected === from && !search.getValue()) {
      // Full discovery can return additional recent rows. Anchor the move
      // to the first older result rather than the previous page length.
      const firstOlder = matches.findIndex((t) => t.modified < since);
      index = Math.min(matches.length - 1, firstOlder < 0 ? index + advance : firstOlder + olderOffset);
    }
    tui.requestRender();
  }
  function move(delta: number) {
    const target = index + delta;
    if (target >= matches.length && delta > 0 && scope === "recent") {
      void load(undefined, matches.length ? delta : 0);
    } else index = Math.max(0, Math.min(target, matches.length - 1));
  }

  function detail(t: Thread, width: number, height: number) {
    const current = live.get(t.id);
    if (current?.exchange) return preview(current.exchange, width, height, theme, current.writing);
    if (!t.path) return [dim("Preview unavailable")];
    if (saved?.id !== t.id) {
      const selected = { id: t.id };
      saved = selected;
      savedExchange(t.path).then(
        (exchange) => {
          if (!closed && saved === selected) {
            saved.exchange = exchange;
            tui.requestRender();
          }
        },
        () => {
          if (!closed && saved === selected) {
            saved.error = true;
            tui.requestRender();
          }
        },
      );
    }
    return saved.exchange
      ? preview(saved.exchange, width, height, theme)
      : [dim(saved.error ? "Preview unavailable" : "Loading…")];
  }

  const overlay = tui.showOverlay(
    {
      invalidate() {},
      handleInput(data) {
        const keys = getKeybindings();
        const jump = getSelectPageIndex(keys, data, index, matches.length, page);
        if (keys.matches(data, "tui.select.cancel")) return close();
        if (matchesKey(data, "f2")) toggle();
        else if (keys.matches(data, "tui.select.confirm") || keys.matches(data, "tui.input.tab")) {
          if (matches[index]) {
            close();
            select(matches[index]);
          }
        } else if (keys.matches(data, "tui.select.down")) move(1);
        else if (keys.matches(data, "tui.select.pageDown")) move(page);
        else if (keys.matches(data, "tui.select.up")) index = Math.max(0, index - 1);
        else if (jump !== undefined) index = jump;
        else if (!search.getValue() && keys.matches(data, "tui.editor.deleteCharBackward")) {
          close();
          editor.insertTextAtCursor("@");
        } else {
          const before = search.getValue();
          search.handleInput(data);
          if (search.getValue() !== before) {
            filter();
            if (search.getValue()) void load();
          }
        }
        tui.requestRender();
      },
      handleMouse(event) {
        if (event.type === "wheel" && event.wheelDelta) {
          move(event.wheelDelta);
          return { handled: true, render: true };
        }
        if (event.type !== "click" || event.button !== "left") return;
        if (event.y === 0 && event.x >= toggleX && event.x < event.width - 2) toggle();
        else if (event.y === 1) return search.handleMouse({ ...event, x: event.x - 2, width: event.width - 4, y: 0 });
        else if (event.y === olderRow && event.x >= 2 && event.x < listWidth + 2)
          void load(undefined, matches.length - index);
        else if (event.x >= 2 && event.x < listWidth + 2 && event.y >= 3 && event.y < 3 + page * step) {
          const i = start + Math.floor((event.y - 3) / step);
          if (matches[i]) index = i;
        }
        return { handled: true, render: true };
      },
      render(width) {
        olderRow = -1;
        if (width < 18) return [truncateToWidth("Esc to close", width)];
        const split = wide() && preference.preview,
          solo = !wide() && peek;
        const inner = width - 4;
        const height = Math.max(2, Math.min(16, tui.terminal.rows - 8));
        const right = split ? Math.floor(inner * 0.4) : solo ? inner : 0;
        listWidth = solo ? 0 : split ? inner - right - 3 : inner;
        // Reserve the marker, two column gaps and age before sharing the remaining cells.
        const available = listWidth - 13;
        const metadata = Math.max(0, available - Math.max(24, Math.floor(available * 0.4)));
        const project = Math.min(projectWidth, Math.max(Math.floor(metadata * 0.4), metadata - branchWidth));
        const branch = Math.min(branchWidth, metadata - project);
        step = listWidth < 58 || (listWidth < 100 && projectWidth + branchWidth > metadata) ? 2 : 1;
        const showOlder = !solo && scope === "recent" && !historyStatus && (height > step || !matches.length);
        page = Math.max(1, Math.floor((height - Number(showOlder)) / step));
        start = Math.max(0, Math.min(start, index, matches.length - page), index - page + 1);
        const selected = matches[index];
        const label = solo ? "F2 list" : split ? "F2 hide preview" : "F2 preview";
        toggleX = width - label.length - 3;
        const title = truncateToWidth("Mention thread", Math.max(0, toggleX - 5));
        const rows = [
          edge("╭─ ") +
            accent(title) +
            edge(" " + "─".repeat(toggleX - visibleWidth(title) - 5) + " ") +
            accent(label) +
            edge(" ─╮"),
          edge("│ ") + search.render(inner)[0] + edge(" │"),
          edge("├" + (split ? "─".repeat(listWidth + 2) + "┬" + "─".repeat(right + 2) : "─".repeat(width - 2)) + "┤"),
        ];
        const list: string[] = [];
        if (!solo)
          for (const [offset, t] of matches.slice(start, start + page).entries()) {
            const active = start + offset === index;
            const peer = live.get(t.id);
            const bulb = peer ? theme.fg(peer.writing ? "success" : "accent", "● ") : dim("○ ");
            const mark = (active ? accent("› ") : "  ") + bulb;
            const time = dim(age(t.modified).padStart(5));
            const lines =
              step === 2
                ? [
                    mark + column(t.title, listWidth - 9) + time,
                    "    " + t.project + (t.branch ? dim(" · " + t.branch) : ""),
                  ]
                : [
                    mark +
                      column(t.title, available - project - branch) +
                      "  " +
                      column(t.project, project) +
                      "  " +
                      dim(column(t.branch || "", branch)) +
                      time,
                  ];
            for (const text of lines) {
              const row = column(text, listWidth);
              list.push(active ? theme.bg("selectedBg", row) : row);
            }
          }
        const heading = solo && selected && height >= 6 ? [accent(selected.title)] : [];
        if (solo && selected && height >= 9)
          heading.push(
            dim([selected.project, selected.branch, age(selected.modified)].filter(Boolean).join(" · ")),
            "",
          );
        const details = right && selected ? [...heading, ...detail(selected, right, height - heading.length)] : [];
        if (!selected)
          (solo ? details : list).push(
            dim(
              historyStatus ||
                (scope === "recent" ? emptyRecent : all.size ? "No matching threads" : "No other sessions"),
            ),
          );
        if (showOlder) {
          olderRow = rows.length + list.length;
          list.push(theme.fg("dim", listWidth >= olderLabel.length ? olderLabel : "  ↓ Older"));
        }
        for (let i = 0; i < height; i++) {
          const left = solo ? "" : column(list[i] || "", listWidth);
          rows.push(
            edge("│ ") +
              left +
              (split ? edge(" │ ") : "") +
              (right ? column(details[i] || "", right) : "") +
              edge(" │"),
          );
        }
        const count = matches.length > page ? `${index + 1}/${matches.length} · ` : "";
        const insert = [keyText("tui.select.confirm"), keyText("tui.input.tab")].filter(Boolean).join("/");
        const cancel = keyText("tui.select.cancel")
          .split("/")[0]
          .replace(/^escape$/, "esc");
        const actions = `${insert} insert · ${cancel} back`;
        const more =
          selected && historyStatus ? `${historyStatus} · ` : !showOlder && scope === "recent" ? "↓ older · " : "";
        const select = visibleWidth(more + count + actions) + 12 <= width - 5 ? "↑↓ select · " : "";
        const hint = truncateToWidth(more + count + select + actions, width - 5);
        rows.push(edge("╰─ ") + dim(hint) + edge(" " + "─".repeat(width - 5 - visibleWidth(hint)) + "╯"));
        return rows;
      },
    },
    {
      get width() {
        // Keep about 60 cells for titles when the checkout names are short.
        const list = Math.min(140, 80 + projectWidth + branchWidth);
        return wide() && preference.preview ? Math.ceil(list / 0.6) : list;
      },
      maxHeight: "100%",
      margin: { top: 1, bottom: 1 },
    },
  );
  return close;
}
