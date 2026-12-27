import {
  CustomEditor,
  type ContextUsage,
  type ExtensionAPI,
  type ExtensionContext,
  type Theme,
  keyHint,
  keyText,
  rawKeyHint,
} from "@earendil-works/pi-coding-agent";
import {
  Input,
  type Markdown,
  type OverlayHandle,
  type Terminal,
  type Text,
  getKeybindings,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { questionId, savedSession } from "../runtime/runs.ts";
import { line, type Run } from "./format.ts";
import { preview } from "./preview.ts";
import { contribute } from "../../../tui/prompt.ts";
import { historyRow, sessionList, visibleRows } from "./taskList.ts";

const minFrameRows = 14;

function modelLabel(r: Run) {
  const full = line(r.pulse?.model ?? r.model);
  return full.includes("/") ? full.slice(full.indexOf("/") + 1) : full;
}

function actionLabel(run: Run) {
  return run.result ? "Resume" : run.contact?.reason === "need_decision" ? "Answer" : "Steer";
}

function contextLabel(usage?: ContextUsage) {
  if (!usage) return "";
  const size = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
    .format(usage.contextWindow)
    .replace("K", "k");
  return (usage.percent == null ? "?" : usage.percent.toFixed(1) + "%") + "/" + size;
}

function status(r: Run, theme: Theme, width: number) {
  const state = r.result?.state ?? (r.pulse ? "running" : "starting");
  if (r.attention) {
    let label = r.attention;
    if (visibleWidth(label) + 2 > width) {
      if (label === "missing heartbeat") label = "no heartbeat";
      if (label === "no progress for 3 minutes") label = "stalled 3m";
    }
    return theme.fg("warning", "! " + label);
  }
  if (!r.result) return theme.fg("accent", "● " + (r.pulse?.tool ? line(r.pulse.tool) : state));
  if (state === "completed") return theme.fg("success", "✓ done");
  return theme.fg(state === "failed" ? "error" : "warning", "! " + state);
}

function cell(text: string, width: number, right = false) {
  const content = truncateToWidth(text, width, "…");
  const pad = " ".repeat(width - visibleWidth(content));
  return right ? pad + content : content + pad;
}

function split(left: string, right: string, width: number) {
  const room = width - visibleWidth(right);
  return room < Math.min(visibleWidth(left), 12) + 2 ? truncateToWidth(left, width) : cell(left, room) + right;
}

function selectionKeys() {
  const up = keyText("tui.select.up"),
    down = keyText("tui.select.down");
  return up === "up" && down === "down" ? "↑↓" : [up, down].filter(Boolean).join("/");
}

function frameTitle(r: Run, position: string, theme: Theme, width: number) {
  // Reserve both corners, the separator and the task position before clipping either label.
  const room = width - 12 - visibleWidth(position);
  const name = line(r.name);
  const stateWidth = room - Math.min(8, visibleWidth(name));
  const state = truncateToWidth(status(r, theme, stateWidth), stateWidth, "…");
  const label = truncateToWidth(name, room - visibleWidth(state), "…");
  const rule = "─".repeat(room - visibleWidth(label) - visibleWidth(state) + 1);
  return (
    theme.fg("border", " ╭─ ") +
    theme.fg("accent", theme.bold(label)) +
    theme.fg("muted", " " + position) +
    theme.fg("border", ` ${rule} `) +
    state +
    theme.fg("border", " ─╮ ")
  );
}

function compactTitle(r: Run, position: string, theme: Theme, width: number) {
  const name = line(r.name);
  const compact = `${position} · `;
  const prefix = `Tasks ${compact}`;
  const minName = Math.min(8, visibleWidth(name));
  const state = status(r, theme, width - visibleWidth(prefix) - minName - 2);
  const room = width - visibleWidth(state) - 2;
  // Only warnings take precedence over the task position. A tool name
  // must not make two similarly named steering targets look identical.
  const showState = room >= minName + (r.attention ? 0 : visibleWidth(compact));
  const available = showState ? room : width;
  const label = [prefix, compact].find((p) => visibleWidth(p) + minName <= available) ?? "";
  const title = theme.bold(label + name);
  return showState ? cell(title, room) + "  " + state : truncateToWidth(title, width, "…");
}

function highlight(row: string, theme: Theme) {
  // Pi's system theme leaves panels transparent without a terminal palette.
  const bg = theme.getBgAnsi("selectedBg");
  if (bg === "\x1b[49m") return theme.inverse(stripTerminalSequences(row));
  // Truncated cells can reset the background before the next column.
  return theme.bg("selectedBg", row.replaceAll("\x1b[0m", "\x1b[0m" + bg));
}

export type TasksContribution = {
  label: (room: number) => { label: string; hint: string };
  readonly visible: boolean;
  readonly selected: boolean;
  readonly viewing: boolean;
};

export function taskPanel(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  send: (run: Run, message: string) => Promise<string>,
  stop: (id: string) => void,
) {
  let list = sessionList([], Date.now());
  let expanded = false;
  let redraw = () => {};
  let viewing = false;
  let close: (() => void) | undefined;
  let inline = () => false;

  function update(items: Run[]) {
    if (!items.length && !list.runs.length) return;
    // Freeze the expiry cutoff, not the task statuses, while navigating.
    const expiryReference = list.selected ? list.expiryReference : Date.now();
    list = sessionList(items, expiryReference, list.selected);
    if (!list.selected || list.currentCount === list.runs.length) expanded = false;
    redraw();
  }

  function leaveList() {
    list.selected = undefined;
    update(list.inventory);
  }

  async function inspect() {
    if (viewing || !list.runs.length) return;
    list.selected ??= list.runs[0].id;
    viewing = true;
    redraw();
    try {
      let terminal: Terminal;
      let overlay: OverlayHandle;
      await ctx.ui.custom<void>(
        (tui, theme, keys, done) => {
          terminal = tui.terminal;
          let transcript: (Text | Markdown)[] = [];
          let offset = 0,
            limit = 0,
            height = 1;
          let disposed = false,
            loading = false,
            loaded = "";
          let sending = false,
            notice = "",
            failed = false;
          const input = new Input({ prompt: "" });
          let draftTarget: Run | undefined;
          let stopTarget: string | undefined;
          let hintTimer: ReturnType<typeof setTimeout> | undefined;
          const cancelKeys = keys.getKeys("tui.select.cancel").filter((key) => key !== "ctrl+c");
          const back = cancelKeys.join("/").replace(/^escape$/, "esc") || "esc";
          const confirm = keys.getKeys("tui.select.confirm").find((key) => key !== "ctrl+c") ?? "enter";
          close = () => done();

          function restoreHintsSoon() {
            hintTimer = setTimeout(() => {
              hintTimer = undefined;
              stopTarget = undefined;
              notice = "";
              tui.requestRender();
            }, 3000);
          }

          async function submit() {
            const run = list.runs[list.selectionIndex];
            const message = input.getValue().trim();
            if (!run || sending || !message || run.contact?.interview) return;
            if (
              draftTarget &&
              (draftTarget.id !== run.id ||
                (!draftTarget.result && run.result) ||
                questionId(draftTarget) !== questionId(run))
            ) {
              const reason =
                draftTarget.id !== run.id ? "Run changed" : run.result ? "Task finished" : "Question changed";
              draftTarget = run;
              notice = `${reason}. Press ${keyText("tui.input.submit")} again to ${actionLabel(run).toLowerCase()}.`;
              tui.requestRender();
              return;
            }
            sending = true;
            notice = "Sending…";
            tui.requestRender();
            try {
              const id = await send(run, message);
              if (disposed) return;
              input.setValue("");
              draftTarget = undefined;
              offset = 0;
              if (id !== run.id) {
                list.selected = id;
                redraw();
                transcript = [];
                loaded = "";
                void refresh();
              }
              notice = run.result ? "Resumed" : run.contact?.expires ? "Answer recorded" : "Steering queued";
              restoreHintsSoon();
            } catch (e) {
              notice = line(String(e));
              failed = true;
            } finally {
              sending = false;
              if (!disposed) tui.requestRender();
            }
          }
          input.onSubmit = () => {
            void submit();
          };
          async function refresh() {
            const run = list.runs[list.selectionIndex];
            if (!run || loading || disposed) return;
            const key = run.id + ":" + run.result?.state;
            if (run.result && loaded === key) return;
            loading = true;
            try {
              const body = await preview(run, list.inventory, theme);
              if (!disposed && run.id === list.selected) {
                transcript = body;
                loaded = key;
              }
            } finally {
              loading = false;
              if (!disposed) tui.requestRender();
            }
          }
          void refresh();
          const timer = setInterval(refresh, 800);
          return {
            get focused() {
              return input.focused;
            },
            set focused(value: boolean) {
              input.focused = value;
            },
            invalidate() {
              input.invalidate();
              for (const entry of transcript) entry.invalidate();
            },
            dispose() {
              disposed = true;
              clearInterval(timer);
              clearTimeout(hintTimer);
              close = undefined;
            },
            handleInput(data: string) {
              if (isKeyRelease(data)) return;
              const run = list.runs[list.selectionIndex];
              const editing = input.getValue().length > 0;
              const interrupt = matchesKey(data, "ctrl+c");
              const pending = stopTarget && stopTarget === run?.id && !run.result;
              if (interrupt && (pending || isKeyRepeat(data))) return;
              stopTarget = undefined;
              if (hintTimer) {
                clearTimeout(hintTimer);
                hintTimer = undefined;
                notice = "";
              }
              if (pending && matchesKey(data, confirm)) {
                try {
                  stop(run.id);
                  void refresh();
                } catch (e) {
                  notice = line(String(e));
                  failed = true;
                }
                tui.requestRender();
                return;
              }
              if (interrupt && !editing && !sending && run && !run.result) {
                notice = "";
                failed = false;
                stopTarget = run.id;
                restoreHintsSoon();
                tui.requestRender();
                return;
              }
              if (keys.matches(data, "tui.select.cancel") || (!cancelKeys.length && matchesKey(data, "escape"))) {
                if (pending || (!sending && editing)) {
                  input.setValue("");
                  notice = "";
                  failed = false;
                  tui.requestRender();
                  return;
                }
                // Hiding directly would focus the next visible overlay instead of the editor.
                overlay.unfocus();
                return done();
              }
              if (sending) return;
              if (!editing && (matchesKey(data, "left") || matchesKey(data, "right"))) {
                notice = "";
                failed = false;
                const { runs, selectionIndex } = list;
                const step = matchesKey(data, "right") ? 1 : -1;
                list.selected = runs[(selectionIndex + step + runs.length) % runs.length]?.id;
                redraw();
                offset = 0;
                transcript = [];
                loaded = "";
                void refresh();
              } else if (keys.matches(data, "tui.select.up")) offset++;
              else if (keys.matches(data, "tui.select.down")) offset--;
              else if (keys.matches(data, "tui.select.pageUp")) offset += height;
              else if (keys.matches(data, "tui.select.pageDown")) offset -= height;
              else if (!editing && matchesKey(data, "home")) offset = limit;
              else if (!editing && matchesKey(data, "end")) offset = 0;
              else if (!run?.contact?.interview && (!run?.result || savedSession(run))) {
                if (!editing) draftTarget = run;
                notice = "";
                failed = false;
                input.handleInput(data);
              }
              offset = Math.max(0, Math.min(offset, limit));
              tui.requestRender();
            },
            render(outerWidth: number) {
              const i = list.selectionIndex;
              const r = list.runs[i];
              if (!r || outerWidth < 6) return [];
              const terminalRows = terminal.rows;
              const framed = outerWidth >= 48 && terminalRows >= minFrameRows;
              // Leave a blank cell outside each border so parent text can't touch it.
              const width = framed ? outerWidth - 8 : outerWidth;
              const rows = framed ? Math.max(minFrameRows, Math.round(terminalRows * 0.63)) - 2 : terminalRows;
              const w = framed ? width : width - 2;
              const action = actionLabel(r);
              const rule = "─".repeat(width);
              const readOnly = r.contact?.interview
                ? "Answer this interview through the parent."
                : r.result && !savedSession(r)
                  ? "No saved session to resume."
                  : undefined;
              const editing = !!input.getValue();
              const separator = theme.fg("muted", " · ");
              const left = keys.getKeys("tui.editor.cursorLeft")[0],
                right = keys.getKeys("tui.editor.cursorRight")[0];
              const edit = left === "left" && right === "right" ? "← →" : [left, right].filter(Boolean).join("/");
              const controls = editing
                ? rawKeyHint(edit, "edit")
                : rawKeyHint("← →", "task") + separator + rawKeyHint(selectionKeys(), "scroll");
              const enter = editing || rows < 5 || action === "Answer" ? action.toLowerCase() : "send";
              const canStop = !editing && !r.result;
              const cancel = canStop
                ? rawKeyHint("ctrl+c", "stop") + separator + rawKeyHint(back, "back")
                : keyHint("tui.select.cancel", editing ? "clear" : "back");
              const actions = readOnly ? cancel : keyHint("tui.input.submit", enter) + separator + cancel;
              let hint = width < visibleWidth(actions) ? cancel : actions;
              if (readOnly && editing) hint = split(theme.fg("muted", line(input.getValue())), actions, width);
              else if (visibleWidth(controls + actions) + 2 <= width) hint = split(controls, actions, width);
              if (canStop && stopTarget === r.id) {
                hint = theme.fg("warning", confirm + " to stop " + line(r.name));
                const dismiss = rawKeyHint(back, "cancel");
                if (visibleWidth(hint + dismiss) + 2 <= width) hint = split(hint, dismiss, width);
              }
              const position = `${i + 1}/${list.runs.length}`;
              const header = [];
              const footer = [];
              if (!framed && rows >= 4) header.push(compactTitle(r, position, theme, width));
              if (rows >= 9) header.push(framed ? "" : theme.fg("dim", rule));
              if (readOnly) {
                if (rows >= 5) footer.push(theme.fg("border", rule));
                footer.push(theme.fg("muted", truncateToWidth(readOnly, width)));
              } else if (framed) {
                footer.push(theme.fg("border", rule));
                footer.push(
                  theme.fg("accent", "› ") +
                    input.render(width - action.length - 3)[0] +
                    theme.fg("accent", " " + action),
                );
              } else {
                if (rows >= 5) footer.push(theme.fg("accent", (rule + ` ${action} ─`).slice(-width)));
                footer.push(input.render(width)[0]);
              }
              if (rows >= 8) footer.push(theme.fg(framed ? "border" : "accent", rule));
              const showNotice = notice && !(hintTimer && r.contact?.expires);
              if (rows >= 3)
                footer.push(truncateToWidth(showNotice ? theme.fg(failed ? "error" : "muted", notice) : hint, width));
              if (rows >= 10) footer.push(theme.fg("muted", split(contextLabel(r.pulse?.usage), modelLabel(r), width)));
              height = rows - header.length - footer.length;
              const lines: string[] = [];
              for (const entry of transcript) {
                if (lines.length) lines.push("");
                lines.push(...entry.render(w));
              }
              const question = r.contact?.interview?.title ?? r.contact?.message;
              if (r.contact?.expires && question) lines.push("", ...wrapTextWithAnsi(line(question), w));
              if (!lines.length) lines.push("Loading…");
              limit = Math.max(0, lines.length - height);
              offset = Math.min(offset, limit);
              const end = lines.length - offset;
              const body = lines
                .slice(Math.max(0, end - height), end)
                .map((s) => (framed ? "" : " ") + truncateToWidth(s, w));
              while (body.length < height) body.push("");
              const content = [...header, ...body, ...footer];
              if (!framed) return content;
              const side = theme.fg("border", "│");
              return [
                frameTitle(r, position, theme, outerWidth),
                ...content.map((row) => " " + side + "  " + cell(row, width) + "  " + side + " "),
                theme.fg("border", " ╰" + "─".repeat(outerWidth - 4) + "╯ "),
              ];
            },
          };
        },
        {
          overlay: true,
          onHandle(handle) {
            overlay = handle;
          },
          overlayOptions: {
            // Pi re-reads width on resize. A borderless view must cover the parent.
            get width() {
              return terminal.rows < minFrameRows ? ("100%" as const) : ("76%" as const);
            },
            minWidth: 60,
            anchor: "center",
          },
        },
      );
    } finally {
      viewing = false;
      if (list.selectionIndex >= list.currentCount) expanded = true;
      redraw();
    }
  }

  const minWidth = 8;
  function position(room = Infinity) {
    const total = expanded || viewing ? list.runs.length : list.currentCount;
    if (list.selected === historyRow) return "Tasks";
    const index = `${list.selectionIndex + 1}/${total}`;
    return `Tasks ${index}`.length <= room ? `Tasks ${index}` : index;
  }
  function navigationHint(room: number) {
    if (viewing) return "";
    const action = list.selected === historyRow ? "open" : "view";
    const cancel = keyText("tui.select.cancel")
      .split("/")[0]
      .replace(/^escape$/, "esc");
    const actions = `${keyText("tui.select.confirm")} ${action} · ${cancel} back`;
    const full = `${selectionKeys()} select · ${actions}`;
    return visibleWidth(full) <= room ? full : actions;
  }

  ctx.ui.setWidget(
    "pi-task-border",
    (tui, theme) => {
      redraw = () => tui.requestRender();
      // Resizes and programmatic drafts can take focus without a keystroke.
      function yieldToEditor() {
        if (viewing || (tui.terminal.columns >= minWidth && !ctx.ui.getEditorText())) return false;
        if (list.selected) leaveList();
        return true;
      }
      function focusedEditor() {
        if (!("getFocusedComponent" in tui) || typeof tui.getFocusedComponent !== "function") return;
        const focus: unknown = tui.getFocusedComponent();
        return focus instanceof CustomEditor ? focus : undefined;
      }
      function summary(width: number) {
        const { runs, activeCount, currentCount } = list;
        const label = activeCount ? `Tasks ${activeCount} active` : theme.fg("muted", `Tasks ${currentCount} recent`);
        const warnings = runs.slice(0, activeCount).filter((run) => run.attention).length;
        if (!warnings) {
          if (visibleWidth(label) <= width) return label;
          const n = String(activeCount || currentCount);
          const short = `Tasks ${n}`.length <= width ? `Tasks ${n}` : truncateToWidth(n, width, "+");
          return activeCount ? short : theme.fg("muted", short);
        }
        const count = `! ${warnings}`;
        const alert = `${count} ${warnings === 1 ? "alert" : "alerts"}`;
        const full = label + theme.fg("warning", ` · ${alert}`);
        const compact = label + theme.fg("warning", ` · ${count}`);
        const warning = alert.length <= width ? alert : count.length <= width ? count : "!";
        return (
          [full, compact].find((text) => visibleWidth(text) <= width) ?? theme.fg("warning", warning.slice(0, width))
        );
      }
      function inspectHint() {
        const down = keyText("tui.editor.cursorDown");
        return theme.fg("muted", down ? `${down === "down" ? "↓" : down} inspect` : "/tasks");
      }
      function taskLabel(room: number) {
        const label = list.selected ? truncateToWidth(position(room), room) : summary(room);
        const hint = list.selected ? theme.fg("muted", navigationHint(room - visibleWidth(label) - 3)) : inspectHint();
        return { label, hint: viewing ? "" : hint };
      }
      const part = contribute<TasksContribution>(pi, ctx.ui, "slopware:tasks", {
        label: taskLabel,
        get visible() {
          return !!(list.currentCount || list.selected);
        },
        get selected() {
          return !!list.selected;
        },
        get viewing() {
          return viewing;
        },
      });
      inline = part.inline;
      const unsubscribe = ctx.ui.onTerminalInput((data) => {
        if (!list.runs.length || viewing || isKeyRelease(data)) return;
        const focus = focusedEditor();
        if (yieldToEditor() || !focus || focus.isShowingAutocomplete()) return;
        const { runs, selected, currentCount, selectionIndex } = list;
        const bindings = getKeybindings();
        if (bindings.matches(data, selected ? "tui.select.down" : "tui.editor.cursorDown")) {
          const next = Math.min(selectionIndex + 1, runs.length - 1);
          list.selected = !expanded && next >= currentCount ? historyRow : runs[next].id;
        } else if (!selected) return;
        else if (bindings.matches(data, "tui.select.up")) list.selected = runs[selectionIndex - 1]?.id;
        else if (bindings.matches(data, "tui.select.cancel")) {
          list.selected = expanded ? historyRow : undefined;
          expanded = false;
        } else if (bindings.matches(data, "tui.select.confirm")) {
          if (selected === historyRow) {
            expanded = true;
            list.selected = runs[currentCount].id;
          } else {
            void inspect().catch((err) => ctx.ui.notify(String(err), "error"));
            return { consume: true };
          }
        } else {
          // Typing goes straight back to the editor, including the first character.
          leaveList();
          return;
        }
        if (!list.selected) leaveList();
        else redraw();
        return { consume: true };
      });
      return {
        invalidate() {},
        dispose() {
          unsubscribe();
          part.dispose();
          redraw = () => {};
        },
        render(width: number) {
          if (list.selected) yieldToEditor();
          const { currentCount, selected } = list;
          if (width < minWidth || !currentCount || selected || inline()) return [];
          return [split(summary(width), inspectHint(), width)];
        },
      };
    },
    { placement: "aboveEditor" },
  );

  ctx.ui.setWidget(
    "pi-tasks",
    (tui, theme) => {
      return {
        invalidate() {},
        render(width: number) {
          const { runs, currentCount, selected } = list;
          if (!selected || width < minWidth) return [];
          const rows: string[] = [];
          if (!inline()) {
            const label = position();
            rows.push(split(label, theme.fg("muted", navigationHint(width - visibleWidth(label) - 2)), width));
          }
          const max = Math.min(4, Math.max(1, Math.floor(tui.terminal.rows / 6)));
          const window = visibleRows(list, expanded || viewing, max);
          const visible = window.filter((r) => r !== historyRow);
          const third = Math.floor(width / 3);
          const states = visible.map((r) => status(r, theme, third));
          // Allow compact warnings more than a third, leaving six name cells and the gutters.
          const stateLimit = Math.max(
            third,
            ...states.map((s, i) => (visible[i].attention ? Math.min(visibleWidth(s), width - 10) : 0)),
          );
          const models = visible.map(modelLabel);
          const stateWidth = Math.min(
            stateLimit,
            Math.max(width >= 32 ? 10 : 0, ...states.map((s) => visibleWidth(s))),
          );
          const modelWidth =
            width < 32 ? 0 : Math.min(third, width - stateWidth - 12, Math.max(...models.map((s) => visibleWidth(s))));
          const nameWidth = width - 4 - stateWidth - (modelWidth ? modelWidth + 2 : 0);
          for (const [i, r] of visible.entries()) {
            const chosen = r.id === selected;
            const prefix = chosen ? theme.fg("accent", "› ") : "  ";
            const name = cell(theme.bold(line(r.name)), nameWidth);
            const model = modelWidth ? "  " + theme.fg("muted", cell(models[i], modelWidth, true)) : "";
            const row = prefix + name + "  " + cell(states[i], stateWidth) + model;
            rows.push(chosen ? highlight(row, theme) : row);
          }
          if (window.includes(historyRow)) {
            const prefix = selected === historyRow ? "› " : "  ";
            const row = cell(
              prefix + theme.fg("muted", `▸ Earlier in this session (${runs.length - currentCount})`),
              width,
            );
            rows.push(selected === historyRow ? highlight(row, theme) : row);
          }
          return rows;
        },
      };
    },
    { placement: "belowEditor" },
  );

  return {
    update,
    async open() {
      if (!list.runs.length) return ctx.ui.notify("No tasks in this session.", "info");
      try {
        await inspect();
      } finally {
        leaveList();
      }
    },
    dispose() {
      close?.();
      ctx.ui.setWidget("pi-task-border", undefined);
      ctx.ui.setWidget("pi-tasks", undefined);
    },
  };
}
