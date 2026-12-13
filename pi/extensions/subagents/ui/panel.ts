import { CustomEditor, type ContextUsage, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, Input, type Markdown, type Text, isKeyRelease, matchesKey, renderFakeCursor, stripTerminalSequences, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { line, type Run } from "./format.ts";
import { preview } from "./preview.ts";

function modelLabel(r: Run) {
  const full = line(r.pulse?.model ?? r.model);
  return full.includes("/") ? full.slice(full.indexOf("/") + 1) : full;
}

function contextLabel(usage?: ContextUsage) {
  if (!usage) return "";
  const size = new Intl.NumberFormat("en", {notation:"compact", maximumFractionDigits:1})
    .format(usage.contextWindow).replace("K", "k");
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
  if (state === "completed") return theme.fg("success", "✓") + theme.fg("muted", " done");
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

function inspectorTitle(r: Run, position: string, theme: Theme, width: number) {
  const name = line(r.name);
  const compact = `${position} · `;
  const prefix = `Tasks ${compact}`;
  const minName = Math.min(8,visibleWidth(name));
  const state = status(r,theme,width - visibleWidth(prefix) - minName - 2);
  const room = width - visibleWidth(state) - 2;
  // Only warnings take precedence over the task position. A tool name
  // must not make two similarly named steering targets look identical.
  const showState = room >= minName + (r.attention ? 0 : visibleWidth(compact));
  const available = showState ? room : width;
  const label = [prefix,compact].find(p => visibleWidth(p) + minName <= available) ?? "";
  const title = theme.bold(label + name);
  return showState ? cell(title,room) + "  " + state : truncateToWidth(title,width,"…");
}

function highlight(row: string, theme: Theme) {
  // Pi's system theme leaves panels transparent without a terminal palette.
  const bg = theme.getBgAnsi("selectedBg");
  if (bg === "\x1b[49m") return theme.inverse(stripTerminalSequences(row));
  // Truncated cells can reset the background before the next column.
  return theme.bg("selectedBg",row.replaceAll("\x1b[0m", "\x1b[0m" + bg));
}

export function taskPanel(ctx: ExtensionContext, send: (run: Run, message: string) => Promise<string>) {
  let runs: Run[] = [];
  let selected: string | undefined;
  let redraw = () => {};
  let viewing = false;
  let close: (() => void) | undefined;
  let restoreCursor: (() => void) | undefined;

  function update(items: Run[]) {
    // Keep active tasks first. Pin selection by ID when completions reorder the list.
    if (!items.length && !runs.length) return;
    runs = [...items.filter(r => !r.result), ...items.filter(r => r.result).reverse()];
    if (selected && !runs.some(r => r.id === selected)) {
      selected = undefined;
      restoreCursor?.();
    }
    redraw();
  }

  async function inspect() {
    if (viewing || !runs.length) return;
    selected ??= runs[0].id;
    viewing = true;
    try {
      await ctx.ui.custom<void>((tui, theme, keys, done) => {
        let transcript: (Text | Markdown)[] = [];
        let offset = 0, limit = 0, height = 1;
        let disposed = false, loading = false, loaded = "";
        let sending = false, notice = "", failed = false;
        const input = new Input({ prompt: "" });
        let draftStartedLive = false;
        close = () => done();

        async function submit() {
          const run = runs.find(r => r.id === selected);
          const message = input.getValue().trim();
          if (!run || sending || !message) return;
          if (run.result && draftStartedLive) {
            draftStartedLive = false;
            notice = "Task finished. Enter again to resume with this message.";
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
            draftStartedLive = false;
            offset = 0;
            if (id !== selected) {
              selected = id;
              transcript = []; loaded = "";
              void refresh();
            }
            notice = run.result ? "Resumed" : "Steering queued";
          } catch (e) {
            notice = line(String(e));
            failed = true;
          } finally {
            sending = false;
            if (!disposed) tui.requestRender();
          }
        }
        input.onSubmit = () => { void submit(); };
        async function refresh() {
          const run = runs.find(r => r.id === selected);
          if (!run || loading || disposed) return;
          const key = run.id + ":" + run.result?.state;
          if (run.result && loaded === key) return;
          loading = true;
          try {
            const body = await preview(run, runs, theme);
            if (!disposed && run.id === selected) {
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
          get focused() { return input.focused; },
          set focused(value: boolean) { input.focused = value; },
          invalidate() { input.invalidate(); },
          dispose() { disposed = true; clearInterval(timer); close = undefined; },
          handleInput(data: string) {
            if (isKeyRelease(data)) return;
            if (keys.matches(data, "tui.select.cancel") || matchesKey(data,"ctrl+c")) {
              if (!sending && input.getValue()) {
                input.setValue(""); notice = ""; failed = false;
                tui.requestRender();
                return;
              }
              return done();
            }
            if (sending) return;
            const editing = input.getValue().length > 0;
            if (!editing && (matchesKey(data,"left") || matchesKey(data,"right"))) {
              notice = ""; failed = false;
              const i = runs.findIndex(r => r.id === selected);
              const step = matchesKey(data,"right") ? 1 : -1;
              selected = runs[(i + step + runs.length) % runs.length]?.id;
              offset = 0; transcript = []; loaded = "";
              void refresh();
            } else if (keys.matches(data,"tui.select.up")) offset++;
            else if (keys.matches(data,"tui.select.down")) offset--;
            else if (keys.matches(data,"tui.select.pageUp")) offset += height;
            else if (keys.matches(data,"tui.select.pageDown")) offset -= height;
            else if (!editing && matchesKey(data,"home")) offset = limit;
            else if (!editing && matchesKey(data,"end")) offset = 0;
            else {
              if (!editing) draftStartedLive = !runs.find(r => r.id === selected)?.result;
              notice = ""; failed = false;
              input.handleInput(data);
            }
            offset = Math.max(0, Math.min(offset,limit));
            tui.requestRender();
          },
          render(width: number) {
            const i = runs.findIndex(r => r.id === selected);
            const r = runs[i];
            if (!r || width < 6) return [];
            const w = width - 2;
            const rows = tui.terminal.rows;
            const action = r.result ? "Resume" : "Steer";
            const rule = "─".repeat(width);
            const editing = !!input.getValue();
            const controls = editing ? "← → edit" : "← → task · ↑↓ scroll";
            const enter = editing || rows < 5 ? action.toLowerCase() : "send";
            const keys = `Enter ${enter} · Esc ${editing ? "clear" : "back"}`;
            const hint = width < visibleWidth(controls + keys) + 2 ? keys : split(controls,keys,width);
            const header = [];
            const footer = [];
            if (rows >= 4) header.push(inspectorTitle(r,`${i+1}/${runs.length}`,theme,width));
            if (rows >= 9) header.push(theme.fg("dim",rule));
            if (rows >= 5) footer.push(theme.fg("accent",(rule + ` ${action} ─`).slice(-width)));
            footer.push(input.render(width)[0]);
            if (rows >= 8) footer.push(theme.fg("accent",rule));
            if (rows >= 3) footer.push(theme.fg(failed ? "error" : "muted",truncateToWidth(notice || hint,width)));
            if (rows >= 10) footer.push(theme.fg("muted",split(contextLabel(r.pulse?.usage),modelLabel(r),width)));
            height = rows - header.length - footer.length;
            const lines: string[] = [];
            for (const entry of transcript) {
              if (lines.length) lines.push("");
              lines.push(...entry.render(w));
            }
            if (!lines.length) lines.push("Loading…");
            limit = Math.max(0, lines.length - height);
            offset = Math.min(offset,limit);
            const end = lines.length - offset;
            const body = lines.slice(Math.max(0,end-height),end).map(s => " " + truncateToWidth(s,w));
            while (body.length < height) body.push("");
            return [...header,...body,...footer];
          }
        };
      }, {overlay:true, overlayOptions:{width:"100%",maxHeight:"100%",anchor:"center"}});
    } finally { viewing = false; redraw(); }
  }

  ctx.ui.setWidget("pi-tasks", (tui, theme) => {
    redraw = () => tui.requestRender();
    const minWidth = 8;
    // Resizes and programmatic drafts can take focus without a keystroke.
    function yieldToEditor() {
      if (tui.terminal.columns >= minWidth && !ctx.ui.getEditorText()) return false;
      if (!viewing) {
        selected = undefined;
        restoreCursor?.();
      }
      return true;
    }
    const unsubscribe = ctx.ui.onTerminalInput(data => {
      if (!runs.length || viewing || isKeyRelease(data)) return;
      if (!("getFocusedComponent" in tui) || typeof tui.getFocusedComponent !== "function") return;
      const focus: unknown = tui.getFocusedComponent();
      if (yieldToEditor() || tui.hasOverlay() || !(focus instanceof CustomEditor) || focus.isShowingAutocomplete()) return;
      const index = runs.findIndex(r => r.id === selected);
      if (matchesKey(data,"down")) {
        if (!selected) {
          // Pi draws a reverse-video space even on unfocused editors. Suppress
          // only the empty prompt's cursor while the list owns navigation.
          const render = focus.render;
          const withoutCursor = (width: number) => {
            const lines = render.call(focus,width);
            if (yieldToEditor()) return lines;
            return lines.map(row => row.replace(CURSOR_MARKER + renderFakeCursor(" "), " "));
          };
          focus.render = withoutCursor;
          restoreCursor = () => {
            if (focus.render === withoutCursor) focus.render = render;
            restoreCursor = undefined;
          };
        }
        selected = runs[Math.min(index + 1,runs.length-1)].id;
      } else if (!selected) return;
      else if (matchesKey(data,"up")) selected = runs[index-1]?.id;
      else if (matchesKey(data,"escape")) selected = undefined;
      else if (matchesKey(data,"return")) {
        void inspect().catch(err => ctx.ui.notify(String(err),"error"));
      } else {
        // Typing goes straight back to the editor, including the first character.
        selected = undefined;
        restoreCursor?.();
        redraw();
        return;
      }
      if (!selected) restoreCursor?.();
      redraw();
      return {consume:true};
    });
    return {
      invalidate() {},
      dispose() { restoreCursor?.(); unsubscribe(); redraw = () => {}; },
      render(width: number) {
        if (!runs.length || width < minWidth) return [];
        const active = runs.filter(r => !r.result).length;
        const index = runs.findIndex(r => r.id === selected);
        const count = index < 0 ? (active ? active + " active" : runs.length + " recent") : (index+1)+"/"+runs.length;
        const hint = index < 0 ? "↓ inspect" : "↑↓ select · Enter view · Esc back";
        const label = "Tasks " + count;
        const rows = [split(active || selected ? label : theme.fg("muted",label),theme.fg("muted",hint),width)];
        const max = Math.min(4,Math.max(1,Math.floor(tui.terminal.rows/6)));
        const start = Math.max(0,index-max+1);
        const visible = runs.slice(start,index < 0 ? Math.min(active,max) : start+max);
        if (!visible.length) return rows;
        const third = Math.floor(width / 3);
        const states = visible.map(r => status(r,theme,third));
        // Allow compact warnings more than a third, leaving six name cells and the gutters.
        const stateLimit = Math.max(third,...states.map((s,i) => visible[i].attention ? Math.min(visibleWidth(s),width-10) : 0));
        const models = visible.map(modelLabel);
        const stateWidth = Math.min(stateLimit,Math.max(width >= 32 ? 10 : 0,...states.map(s => visibleWidth(s))));
        const modelWidth = width < 32 ? 0 : Math.min(third,width - stateWidth - 12,Math.max(...models.map(s => visibleWidth(s))));
        const nameWidth = width - 4 - stateWidth - (modelWidth ? modelWidth + 2 : 0);
        for (const [i,r] of visible.entries()) {
          const current = r.id === selected;
          const prefix = current ? theme.fg("accent","› ") : "  ";
          const name = cell(theme.bold(line(r.name)),nameWidth);
          const model = modelWidth ? "  " + theme.fg("muted",cell(models[i],modelWidth,true)) : "";
          const row = prefix + name + "  " + cell(states[i],stateWidth) + model;
          rows.push(current ? highlight(row,theme) : row);
        }
        return rows;
      }
    };
  }, {placement:"belowEditor"});

  return {
    update,
    async open() {
      if (!runs.length) return ctx.ui.notify("No tasks in this session.", "info");
      await inspect();
      selected = undefined;
      redraw();
    },
    dispose() { close?.(); ctx.ui.setWidget("pi-tasks",undefined); }
  };
}
