import { basename } from "node:path";
import { getSelectListTheme, keyText, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Input, isKeyRelease, SelectList, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Job } from "./connection.ts";

export const status = {
  scheduled: "Scheduled", due: "Due", waiting: "Waiting for you", running: "Dispatched",
  review: "Needs review", finished: "Turn finished", cancelled: "Cancelled", dismissed: "Dismissed",
};
const history = (job: Job) => ["finished", "cancelled", "dismissed"].includes(job.status);
const line = (value: string) => stripTerminalSequences(value).replace(/\s+/g, " ").trim();
const date = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const shortStatus = {
  scheduled: "Planned", due: "Due", waiting: "Waiting", running: "Sent",
  review: "Review", finished: "Done", cancelled: "Stopped", dismissed: "Closed",
};

// The native dialog wraps its title but cannot scroll it. Keep actions visible even for a full prompt or unit file.
export function choose(ctx: ExtensionContext, text: string, actions: string[], signal?: AbortSignal) {
  if (signal?.aborted) return Promise.resolve(undefined);
  const width = Math.max(1, process.stdout.columns - 2);
  if (wrapTextWithAnsi(text, width).length + actions.length + 11 <= process.stdout.rows) {
    return ctx.ui.select(text, actions, { signal });
  }
  return ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
    const list = new SelectList(actions.map(value => ({ value, label: value })), actions.length, getSelectListTheme());
    const cancel = () => done(undefined);
    list.onSelect = item => done(item.value);
    list.onCancel = cancel;
    signal?.addEventListener("abort", cancel, { once: true });
    let offset = 0, page = 1;
    return {
      dispose() { signal?.removeEventListener("abort", cancel); },
      invalidate() { list.invalidate(); },
      handleInput(data) {
        if (isKeyRelease(data)) return;
        if (keys.matches(data, "tui.select.pageUp")) offset -= page;
        else if (keys.matches(data, "tui.select.pageDown")) offset += page;
        else list.handleInput(data);
        tui.requestRender();
      },
      render(columns) {
        const body = wrapTextWithAnsi(text, Math.max(1, columns - 2));
        const options = list.render(columns);
        page = Math.max(1, tui.terminal.rows - options.length - 5);
        offset = Math.max(0, Math.min(offset, body.length - page));
        const scroll = body.length > page ? `${keyText("tui.select.pageUp")}/${keyText("tui.select.pageDown")} ${offset + 1}–${offset + page}/${body.length} · ` : "";
        const hint = `${scroll}${keyText("tui.select.confirm")} select · ${keyText("tui.select.cancel").split("/")[0]} back`;
        const border = theme.fg("borderAccent", "─".repeat(columns));
        return [border, ...body.slice(offset, offset + page).map(s => ` ${s}`), "", ...options, "",
          theme.fg("muted", truncateToWidth(` ${hint}`, columns)), border];
      },
    };
  }, { overlay: true, overlayOptions: { width: 86 } });
}

export function schedulesPanel(ctx: ExtensionContext) {
  const search = new Input({ prompt: "› ", placeholder: "Task, project or session",
    placeholderStyle: text => ctx.ui.theme.fg("dim", text) });
  let selected = "", past = false;
  let update: ((jobs: Job[]) => void) | undefined;
  function open(initial: Job[]) {
    return ctx.ui.custom<Job | undefined>((tui, theme, keys, done) => {
      let jobs = initial, rows: Job[] = [], index = 0, page = 1;
      function filter() {
        const query = search.getValue().toLowerCase().trim();
        rows = jobs.filter(j => history(j) === past && (!query ||
          `${j.prompt} ${j.cwd} ${j.session} ${status[j.status]}`.toLowerCase().includes(query)));
        if (past) rows.reverse();
        // Group by session without losing the order of each group's first deadline.
        const groups = new Map<string, Job[]>([[ctx.sessionManager.getSessionId(), []]]);
        for (const job of rows) {
          if (!groups.has(job.session)) groups.set(job.session, []);
          groups.get(job.session)!.push(job);
        }
        rows = [...groups.values()].flat();
        index = Math.max(0, rows.findIndex(j => j.key === selected));
        selected = rows[index]?.key;
      }
      filter();
      update = latest => { jobs = latest; filter(); tui.requestRender(); };
      return {
        get focused() { return search.focused; },
        set focused(value) { search.focused = value; },
        invalidate() { search.invalidate(); },
        dispose() { update = undefined; },
        handleInput(data) {
          if (isKeyRelease(data)) return;
          if (keys.matches(data, "tui.select.cancel")) return done(undefined);
          if (keys.matches(data, "tui.select.confirm")) {
            if (rows[index]) done(rows[index]);
            return;
          }
          if (keys.matches(data, "tui.select.up")) index--;
          else if (keys.matches(data, "tui.select.down")) index++;
          else if (keys.matches(data, "tui.select.pageUp")) index -= page;
          else if (keys.matches(data, "tui.select.pageDown")) index += page;
          else {
            if (keys.matches(data, "tui.input.tab")) past = !past;
            else search.handleInput(data);
            filter();
          }
          index = Math.max(0, Math.min(index, rows.length - 1));
          selected = rows[index]?.key;
          tui.requestRender();
        },
        render(width) {
          const w = Math.max(1, width - 4);
          const edge = (s: string) => theme.fg("borderAccent", s);
          const dim = (s: string) => theme.fg("muted", s);
          function row(text: string) {
            const clipped = truncateToWidth(text, w, "…");
            return edge("│ ") + clipped + " ".repeat(Math.max(0, w - visibleWidth(clipped))) + edge(" │");
          }
          const count = rows.length ? `  ${index + 1}/${rows.length}` : "";
          const heading = `${past ? "Schedule history" : "Schedules"}${count}`;
          const title = truncateToWidth(` ${heading}${heading.length + 15 <= w ? " · local time" : ""} `, w);
          const result = [edge("╭─") + theme.bold(title) + edge("─".repeat(Math.max(0, w - visibleWidth(title))) + "─╮"),
            row(search.render(w)[0]), row(dim("─".repeat(w)))];
          page = Math.max(1, Math.min(10, tui.terminal.rows - 8));
          const start = Math.max(0, Math.min(index - Math.floor(page / 2), rows.length - page));
          if (!rows.length) result.push(row(dim(search.getValue() ? "No matching schedules" : past ? "No history yet" : "No pending schedules")));
          const compact = w < 41;
          const gap = compact ? 1 : 2;
          for (const job of rows.slice(start, start + page)) {
            const current = job.key === selected;
            const label = job.status === "scheduled" && w >= 54 ? (job.auto ? "Run if idle" : "Ask when due")
              : (compact ? shortStatus : status)[job.status];
            const state = job.status === "review" || job.status === "waiting" ? theme.fg("warning", label) : dim(label);
            const stamp = (compact ? shortDate : date).format(job.at).replace(",", "");
            const time = w < 26 ? stamp.slice(-5) : stamp;
            const room = Math.max(1, w - time.length - label.length - 2 - gap * 2);
            const id = room >= 16 ? ` · ${job.session.slice(-6)}` : "";
            const name = truncateToWidth(line(basename(job.cwd)), room - id.length, "…") + dim(id);
            const prefix = current ? theme.fg("accent", "› ") : "  ";
            const item = prefix + (current ? theme.fg("accent", time) : time) + " ".repeat(gap) + name +
              " ".repeat(Math.max(0, room - visibleWidth(name)) + gap) + state;
            result.push(row(current ? theme.bg("selectedBg", item) : item));
          }
          const job = rows[index];
          result.push(row(dim("─".repeat(w))), row(job ? theme.bold(line(job.prompt)) : dim("Type to filter · Times are local")));
          const cancel = keyText("tui.select.cancel").split("/")[0].replace(/^escape$/, "esc");
          const open = keyText("tui.select.confirm"), tab = keyText("tui.input.tab");
          const toggle = `${tab} ${past ? "pending" : "history"}`;
          const arrows = keyText("tui.select.up").replace(/^up$/, "↑") + keyText("tui.select.down").replace(/^down$/, "↓");
          const hint = `${open} open · ${toggle} · ${cancel} close`;
          const hints = [`${arrows} select · ${hint}`, hint, `${open.replace(/^enter$/, "↵")} open  ${toggle}  ${cancel}`, `${cancel} close  ${tab}  ${open}`];
          result.push(row(dim(hints.find(s => visibleWidth(s) <= w) ?? cancel)), edge("╰" + "─".repeat(w + 2) + "╯"));
          return result.map(s => truncateToWidth(s, width));
        },
      };
    }, { overlay: true, overlayOptions: { width: 86 } });
  }
  return { open, get update() { return update; } };
}
