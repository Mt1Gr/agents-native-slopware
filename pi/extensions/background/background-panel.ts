import { keyText, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  Input,
  isKeyRelease,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { choose } from "../../automation/choose.ts";
import { listPage, panelOverlay } from "../../automation/panel.ts";

export type Row = {
  id: string;
  name: string;
  tree: string;
  local: boolean;
  mine: boolean;
  supervisor: string;
  status: string;
  prompt: string;
  provider: string;
  model: string;
  at: number;
  delayed?: boolean;
  started?: number;
  minutes: number;
  maxTurns: number;
  usedMs: number;
  rounds: number;
  unread: boolean;
  archived: boolean;
  uncertain?: boolean;
  question?: { id: string; text: string; command?: string };
  result?: string;
  activity?: string[];
  history?: string[];
  base?: string | null;
  cwd?: string;
  pendingModel?: string;
  cleaned?: boolean;
};

const scopes = ["Project + mine", "Global", "Archived"];
const clean = (text: string) =>
  stripTerminalSequences(text)
    .replace(/\t/g, "  ")
    .replace(/[^\P{Cc}\n]/gu, "");
const line = (text: string) => clean(text).replace(/\s+/g, " ").trim();
const scheduledTime = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function actions(row: Row, canSchedule: boolean) {
  const options: string[] = [];
  const active = ["queued", "running", "waiting", "paused"].includes(row.status);
  if (!row.archived) {
    if (row.status === "scheduled" || (row.status === "review" && row.delayed && !row.started)) {
      if (canSchedule) {
        if (row.status === "review") options.push("Review");
        options.push("Edit schedule");
      }
      options.push("Cancel schedule");
    } else if (row.status === "held") options.push("Cancel schedule");
    else if (row.status === "paused") options.push("Retry");
    else if (row.status === "review") options.push("Review");
    else if (!row.question?.command) options.push("Give feedback");
    if (row.question?.command) options.push("Approve command", "Deny command");
    if (!row.mine) options.push("Supervise here");
    if (active || row.status === "scheduled") options.push("Model");
    if (active) options.push("Stop");
  }
  if (row.base && row.cwd) options.push("Diff");
  if (row.unread && !row.question) options.push("Mark read");
  if (row.archived) options.push("Restore");
  else if (["finished", "failed", "stopped"].includes(row.status)) options.push("Archive");
  if (row.cwd && row.base && !row.cleaned && ["finished", "failed", "stopped"].includes(row.status))
    options.push("Clean up");
  return options;
}

export async function browse(
  ctx: ExtensionContext,
  api: {
    canSchedule: boolean;
    list(): Promise<Row[]>;
    get(id: string): Promise<Row>;
    act(action: string, row: Row): Promise<boolean>;
  },
  initial?: string,
) {
  const search = new Input({
    prompt: "› ",
    placeholder: "Name, tree, status or ID",
    placeholderStyle: (text) => ctx.ui.theme.fg("dim", text),
  });
  const cancel = keyText("tui.select.cancel")
    .split("/")[0]
    .replace(/^escape$/, "esc");
  const enter = keyText("tui.select.confirm"),
    tab = keyText("tui.input.tab");
  let scope = 0,
    selected = "",
    history = false,
    offset = 0,
    follow = true;
  let detail: Row | undefined;

  function inspect(latest: Row) {
    if (!detail) history = false;
    if (!history && (!detail || latest.question?.id !== detail.question?.id || latest.result !== detail.result)) {
      offset = 0;
      follow = !latest.question && !latest.result && latest.status !== "scheduled";
    }
    detail = latest;
  }

  if (initial) {
    selected = initial;
    inspect(await api.get(initial));
  }
  while (true) {
    let jobs = detail ? [] : await api.list();
    const choice = await ctx.ui.custom<Row | undefined>((tui, theme, keys, done) => {
      let rows: Row[] = [],
        index = 0,
        page = 1,
        end = 0,
        error = "";
      function filter() {
        const query = search.getValue().trim().toLowerCase();
        rows = jobs.filter(
          (j) =>
            j.archived === (scope === 2) &&
            (scope !== 0 || j.local || j.mine) &&
            `${j.name} ${j.tree} ${j.status} ${j.id}`.toLowerCase().includes(query),
        );
        rows.sort(
          (a, b) => Number(!!b.question || b.status === "waiting") - Number(!!a.question || a.status === "waiting"),
        );
        index = Math.max(
          0,
          rows.findIndex((j) => j.id === selected),
        );
        selected = rows[index]?.id ?? "";
      }
      if (!detail) filter();
      let disposed = false;
      let timer = setTimeout(refresh, 1500);
      async function refresh() {
        try {
          if (detail) {
            const latest = await api.get(detail.id);
            if (disposed) return;
            inspect(latest);
          } else {
            jobs = await api.list();
            if (disposed) return;
            filter();
          }
          error = "";
        } catch (e) {
          if (disposed) return;
          error = line(String(e));
        }
        tui.requestRender();
        timer = setTimeout(refresh, 1500);
      }
      const edge = (s: string) => theme.fg("borderAccent", s);
      const dim = (s: string) => theme.fg("muted", s);
      function state(j: Row) {
        const label = `${j.unread ? "● " : ""}${line(j.status)}`;
        return theme.fg(
          j.status === "failed"
            ? "error"
            : j.question || ["waiting", "review", "paused", "held"].includes(j.status)
              ? "warning"
              : j.status === "finished"
                ? "success"
                : j.status === "running"
                  ? "accent"
                  : "muted",
          label,
        );
      }
      return {
        get focused() {
          return !detail && search.focused;
        },
        set focused(value) {
          search.focused = !detail && value;
        },
        invalidate() {
          search.invalidate();
        },
        dispose() {
          disposed = true;
          clearTimeout(timer);
        },
        handleInput(data) {
          if (isKeyRelease(data)) return;
          if (keys.matches(data, "tui.select.cancel")) return done(undefined);
          if (keys.matches(data, "tui.select.confirm")) {
            if (!error && (detail || rows[index])) done(detail ?? rows[index]);
            return;
          }
          const delta = keys.matches(data, "tui.select.up")
            ? -1
            : keys.matches(data, "tui.select.down")
              ? 1
              : keys.matches(data, "tui.select.pageUp")
                ? -page
                : keys.matches(data, "tui.select.pageDown")
                  ? page
                  : 0;
          const toggle = keys.matches(data, "tui.input.tab");
          if (detail) {
            if (toggle) {
              history = !history;
              offset = 0;
              follow = !history && !detail.question && !detail.result;
            } else if (delta) {
              offset = Math.max(0, Math.min(end, offset + delta));
              follow = !history && offset === end;
            }
          } else if (delta) {
            index = Math.max(0, Math.min(index + delta, rows.length - 1));
            selected = rows[index]?.id ?? "";
          } else {
            if (toggle) scope = (scope + 1) % scopes.length;
            else search.handleInput(data);
            filter();
          }
          tui.requestRender();
        },
        render(width) {
          const w = Math.max(1, width - 4);
          function row(text: string) {
            const clipped = truncateToWidth(text, w, "…");
            return edge("│ ") + clipped + " ".repeat(Math.max(0, w - visibleWidth(clipped))) + edge(" │");
          }
          const divider = row(dim("─".repeat(w)));
          const result: string[] = [];
          let heading: string, hints: string[];
          if (detail) {
            const j = detail;
            const used = Math.floor(j.usedMs / 1000);
            const budget = `${Math.floor(used / 60)}:${String(used % 60).padStart(2, "0")}/${j.minutes}m · ${j.rounds}/${j.maxTurns} turns`;
            result.push(
              row(`${state(j)}  ${line(j.tree)} · ${line(j.id)}`),
              row(dim(budget)),
              row(dim(`Supervisor: ${j.mine ? "This session" : line(j.supervisor)}`)),
              divider,
            );
            const body: string[] = [];
            function section(title: string, text: string, warning = false) {
              body.push(theme.fg(warning ? "warning" : "accent", title), ...wrapTextWithAnsi(clean(text), w));
            }
            if (history)
              section("History", [...(j.history ?? []), ...(j.activity ?? [])].join("\n") || "No history yet");
            else {
              if (j.uncertain && j.unread)
                section("Delivery uncertain", "Check the supervisor chat before replying.", true);
              if (j.question)
                section("Waiting for you", [j.question.text, j.question.command].filter(Boolean).join("\n"), true);
              if (j.result)
                section(j.status === "held" ? "On hold" : j.status === "paused" ? "Paused" : "Result", j.result);
              if (j.status === "scheduled") section("Scheduled · local time", scheduledTime.format(j.at));
              section("Task", j.prompt);
              section("Model", `${j.provider}/${j.model}${j.pendingModel ? " · pending next request" : ""}`);
              if (j.base && j.cwd) section("Worktree", j.cleaned ? "Removed" : j.cwd);
              const activity = j.activity?.filter((s) => !s.includes(": ") && s !== j.result);
              if (activity?.length) section("Activity", activity.slice(-10).join("\n"));
            }
            page = Math.max(1, tui.terminal.rows - 8);
            end = Math.max(0, body.length - page);
            offset = follow ? end : Math.min(offset, end);
            result.push(...body.slice(offset, offset + page).map(row));
            const count = end ? `${offset + 1}–${offset + page}/${body.length}  ` : "";
            heading = count + line(j.name);
            const toggle = `${tab} ${history ? "details" : "history"}`;
            hints = [
              `↑↓ scroll · ${enter} actions · ${toggle} · ${cancel} back`,
              `${enter} actions · ${toggle} · ${cancel}`,
              `${enter.replace(/^enter$/, "↵")} actions  ${toggle}`,
            ];
          } else {
            const count = rows.length ? `  ${index + 1}/${rows.length}` : "";
            heading = (w >= 38 ? "Background · " : "") + scopes[scope] + count;
            result.push(row(search.render(w)[0]), divider);
            page = listPage(tui.terminal.rows);
            const start = Math.max(0, Math.min(index - Math.floor(page / 2), rows.length - page));
            if (!rows.length) result.push(row(dim(search.getValue() ? "No matching tasks" : "No tasks here")));
            for (const j of rows.slice(start, start + page)) {
              const current = j.id === selected;
              const label = state(j),
                room = Math.max(1, w - visibleWidth(label) - 3);
              const name = truncateToWidth(line(j.name), room, "…");
              const rest = room - visibleWidth(name);
              const tree = rest > 5 ? dim(truncateToWidth(` · ${line(j.tree)}`, rest, "…")) : "";
              const item =
                (current ? theme.fg("accent", "› " + name) : "  " + name) +
                tree +
                " ".repeat(Math.max(1, rest - visibleWidth(tree) + 1)) +
                label;
              result.push(row(current ? theme.bg("selectedBg", item) : item));
            }
            const j = rows[index];
            result.push(
              divider,
              row(j ? theme.bold(line(j.question?.text || j.result || j.prompt)) : dim("Type to filter")),
            );
            const toggle = `${tab} ${scopes[(scope + 1) % scopes.length].toLowerCase()}`;
            hints = [
              `↑↓ select · ${enter} inspect · ${toggle} · ${cancel} close`,
              `${enter} inspect · ${toggle} · ${cancel}`,
              `${enter.replace(/^enter$/, "↵")} inspect  ${tab} scope`,
            ];
          }
          const title = truncateToWidth(` ${heading} `, w);
          result.unshift(
            edge("╭─") + theme.bold(title) + edge("─".repeat(Math.max(0, w - visibleWidth(title))) + "─╮"),
          );
          result.push(
            row(error ? theme.fg("error", error) : dim(hints.find((s) => visibleWidth(s) <= w) ?? hints.at(-1)!)),
            edge("╰" + "─".repeat(w + 2) + "╯"),
          );
          return result.map((s) => truncateToWidth(s, width));
        },
      };
    }, panelOverlay);
    if (!choice) {
      if (!detail || initial) return;
      detail = undefined;
      continue;
    }
    if (detail) {
      const title = [line(choice.name), clean(choice.question?.command ?? "")].filter(Boolean).join("\n");
      const action = await choose(ctx, title, actions(choice, api.canSchedule));
      if (action && (await api.act(action, choice))) return;
    }
    inspect(await api.get(choice.id));
  }
}
