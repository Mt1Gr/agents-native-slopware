import { CustomEditor, type ContextUsage, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Input, type Markdown, type Text, isKeyRelease, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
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

function status(r: Run, theme: Theme) {
  const state = r.result?.state ?? (r.pulse ? "running" : "starting");
  if (r.attention) return theme.fg("warning", "! " + r.attention);
  if (!r.result) return theme.fg("accent", "● " + (r.pulse?.tool ? line(r.pulse.tool) : state));
  if (state === "completed") return theme.fg("success", "✓ done");
  return theme.fg("warning", "! " + state);
}

export function taskPanel(ctx: ExtensionContext, send: (run: Run, message: string) => Promise<string>) {
  let runs: Run[] = [];
  let selected: string | undefined;
  let redraw = () => {};
  let viewing = false;
  let close: (() => void) | undefined;

  function update(items: Run[]) {
    // Keep active tasks first. Pin selection by ID when completions reorder the list.
    if (!items.length && !runs.length) return;
    runs = [...items.filter(r => !r.result), ...items.filter(r => r.result).reverse()];
    if (selected && !runs.some(r => r.id === selected)) selected = undefined;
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
            const w = width - 4;
            const edge = (s: string) => theme.fg("accent",s);
            const row = (s: string) => {
              const content = truncateToWidth(s,w);
              return edge("│ ") + content + " ".repeat(Math.max(0,w-visibleWidth(content))) + edge(" │");
            };
            // Fill the viewport even for a short transcript. Keep one row of
            // parent context above and below, and reserve room for the editor.
            height = Math.max(1, tui.terminal.rows - 9);
            const lines: string[] = [];
            for (const entry of transcript) {
              if (lines.length) lines.push("");
              lines.push(...entry.render(w));
            }
            if (!lines.length) lines.push("Loading…");
            limit = Math.max(0, lines.length - height);
            offset = Math.min(offset,limit);
            const end = lines.length - offset;
            const body = lines.slice(Math.max(0,end-height),end).map(row);
            while (body.length < height) body.push(row(""));
            const prompt = theme.fg("accent",r.result ? "Resume › " : "Steer › ");
            const hint = input.getValue() ? (r.result ? "Enter resume" : "Enter steer") + " · Esc clear · ← → edit" :
              (r.result ? "Saved" : "Live") + " · Esc back · ← → task · ↑ ↓ scroll · Enter send";
            const title = theme.fg("accent", theme.bold(`Task ${i+1}/${runs.length} · ${line(r.name)}`)) +
              "  " + status(r,theme) + theme.fg("muted", "  ·  " + modelLabel(r));
            const usage = contextLabel(r.pulse?.usage);
            const space = w - usage.length;
            const header = usage && space >= 12 ? truncateToWidth(title,space-1) +
              " ".repeat(Math.max(1,space-visibleWidth(title))) + theme.fg("muted",usage) : title;
            return [
              edge("╭"+"─".repeat(width-2)+"╮"),
              row(header),
              row(theme.fg("dim","─".repeat(w))),
              ...body,
              row(theme.fg("dim","─".repeat(w))),
              row(prompt + input.render(Math.max(1,w-visibleWidth(prompt)))[0]),
              row(theme.fg(failed ? "warning" : "muted", notice || hint)),
              edge("╰"+"─".repeat(width-2)+"╯"),
            ];
          }
        };
      }, {overlay:true, overlayOptions:{width:"100%",maxHeight:"100%",anchor:"center"}});
    } finally { viewing = false; redraw(); }
  }

  ctx.ui.setWidget("pi-tasks", (tui, theme) => {
    redraw = () => tui.requestRender();
    const unsubscribe = ctx.ui.onTerminalInput(data => {
      if (!runs.length || viewing || isKeyRelease(data)) return;
      const focus = tui.getFocusedComponent();
      if (tui.hasOverlay() || !(focus instanceof CustomEditor) ||
          focus.isShowingAutocomplete() || ctx.ui.getEditorText() !== "") return;
      const index = runs.findIndex(r => r.id === selected);
      if (matchesKey(data,"down")) selected = runs[Math.min(index + 1,runs.length-1)].id;
      else if (!selected) return;
      else if (matchesKey(data,"up")) selected = runs[index-1]?.id;
      else if (matchesKey(data,"escape")) selected = undefined;
      else if (matchesKey(data,"return")) {
        void inspect().catch(err => ctx.ui.notify(String(err),"error"));
      } else {
        // Typing goes straight back to the editor, including the first character.
        selected = undefined;
        redraw();
        return;
      }
      redraw();
      return {consume:true};
    });
    return {
      invalidate() {},
      dispose() { unsubscribe(); redraw = () => {}; },
      render(width: number) {
        if (!runs.length || width < 8) return [];
        const active = runs.filter(r => !r.result).length;
        const index = runs.findIndex(r => r.id === selected);
        const count = index < 0 ? (active ? active + " active" : runs.length + " recent") : (index+1)+"/"+runs.length;
        const hint = index < 0 ? "↓ inspect" : "↑↓ select · Enter view · Esc back";
        const rows = [truncateToWidth(theme.fg("accent", " Tasks "+count) + theme.fg("muted", "  "+hint),width)];
        const max = Math.min(4,Math.max(1,Math.floor(tui.terminal.rows/6)));
        const start = Math.max(0,index-max+1);
        for (const r of runs.slice(start,index < 0 ? Math.min(active,max) : start+max)) {
          const current = r.id === selected;
          const prefix = current ? theme.fg("accent"," › ") : "   ";
          const state = status(r,theme);
          const model = modelLabel(r);
          const available = width - visibleWidth(state) - 8;
          const nameWidth = Math.max(6,available - Math.min(visibleWidth(model),Math.floor(available / 2)));
          const name = theme.bold(truncateToWidth(line(r.name),nameWidth));
          const row = truncateToWidth(prefix + name + "  " + state + theme.fg("muted"," · " + model), width);
          rows.push(current ? theme.bg("selectedBg",row) : row);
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
