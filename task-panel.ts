import { execFile } from "node:child_process";
import { open } from "node:fs/promises";
import { promisify } from "node:util";
import { CustomEditor, parseSessionEntries, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import { Text, isKeyRelease, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { inventory, summary } from "./tasks.mjs";

type Run = ReturnType<typeof inventory>[number];
const exec = promisify(execFile);
const clean = (s: string) => stripTerminalSequences(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, " ");
const line = (s: string) => clean(s).replace(/\s+/gu, " ").trim();

type Item = ReturnType<typeof summary>;

// Keep the full tool payload for the model and expanded view, not every chat row.
export function compact(items: Item[]) {
  return items.map(r => [r.name, r.attention ?? r.state,
    truncateToWidth(line(r.text ?? r.tool ?? r.model), 90)].join(" · ")).join("\n");
}

export function taskResult(result: { details?: Item | Item[]; content: {type:string; text?:string}[] },
  {expanded}: {expanded:boolean}, theme: Theme) {
  const data = result.details;
  const items = Array.isArray(data) ? data : data?.id ? [data] : undefined;
  if (!items || expanded) {
    return new Text(clean(result.content.map(c => c.text ?? "").join("\n")),0,0);
  }
  const visible = items.slice(-4);
  const extra = items.length > visible.length ? " · +" + (items.length - visible.length) + " more" : "";
  return new Text(theme.fg("muted",compact(visible) || "No tasks") + extra,0,0);
}

function status(r: Run, theme: Theme) {
  const state = r.result?.state ?? (r.pulse ? "running" : "starting");
  if (r.attention) return theme.fg("warning", "! " + r.attention);
  if (!r.result) return theme.fg("accent", "● " + (r.pulse?.tool ? line(r.pulse.tool) : state));
  if (state === "completed") return theme.fg("success", "✓ done");
  return theme.fg("warning", "! " + state);
}

// Read only a bounded tail, never open the child's session for writing. Resuming
// a task appends to the same file, so don't include later turns in old runs.
async function history(r: Run) {
  const file = r.pulse?.file;
  if (!file) return "";
  const handle = await open(file, "r");
  try {
    const {size} = await handle.stat();
    const length = Math.min(size, 512 * 1024);
    const buffer = Buffer.alloc(length);
    const {bytesRead} = await handle.read(buffer, 0, length, size - length);
    const entries = parseSessionEntries(buffer.toString("utf8", 0, bytesRead));
    const lines: string[] = size > length ? ["… earlier history omitted"] : [];
    for (const e of entries) {
      if (e.type !== "message" || Date.parse(e.timestamp) > r.result.ended) continue;
      const m = e.message;
      if (m.role !== "user" && m.role !== "assistant" && m.role !== "toolResult") continue;
      const body = typeof m.content === "string" ? m.content : m.content.map(part =>
        part.type === "text" ? part.text : part.type === "toolCall" ? "→ " + part.name : ""
      ).filter(Boolean).join("\n");
      if (body) lines.push((m.role === "toolResult" ? m.toolName : m.role) + " › " + body.slice(0, 5000));
    }
    return lines.join("\n\n");
  } finally { await handle.close(); }
}

async function preview(r: Run) {
  if (r.result) {
    const transcript = await history(r).catch(() => "");
    const result = r.result.text?.slice(-6000) ?? "";
    return [transcript || r.prompt, transcript && transcript.endsWith(result) ? "" : result]
      .filter(Boolean).join("\n\n");
  }
  // No attach, resize or keystrokes: the actual interactive child stays in control.
  const {stdout} = await exec("tmux", ["-L", "pi-tasks", "capture-pane", "-p", "-J",
    "-S", "-200", "-t", "task-" + r.id], {timeout: 1500});
  return stdout.trimEnd() || r.prompt;
}

export function taskPanel(ctx: ExtensionContext) {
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
        let text = "", offset = 0, limit = 0, height = 1;
        let disposed = false, loading = false, loaded = "";
        close = () => done();
        async function refresh() {
          const run = runs.find(r => r.id === selected);
          if (!run || loading || disposed) return;
          const key = run.id + ":" + run.result?.state;
          if (run.result && loaded === key) return;
          loading = true;
          try {
            const body = await preview(run);
            if (!disposed && run.id === selected) {
              text = clean(body);
              loaded = key;
            }
          } catch {
            if (run.id === selected) text = "Waiting for terminal…";
          } finally {
            loading = false;
            if (!disposed) tui.requestRender();
          }
        }
        void refresh();
        const timer = setInterval(refresh, 800);
        return {
          invalidate() {},
          dispose() { disposed = true; clearInterval(timer); close = undefined; },
          handleInput(data: string) {
            if (isKeyRelease(data)) return;
            if (keys.matches(data, "tui.select.cancel") || matchesKey(data,"q") || matchesKey(data,"ctrl+c")) return done();
            if (matchesKey(data,"left") || matchesKey(data,"right")) {
              const i = runs.findIndex(r => r.id === selected);
              const step = matchesKey(data,"right") ? 1 : -1;
              selected = runs[(i + step + runs.length) % runs.length]?.id;
              offset = 0; text = ""; loaded = "";
              void refresh();
            } else if (keys.matches(data,"tui.select.up")) offset++;
            else if (keys.matches(data,"tui.select.down")) offset--;
            else if (keys.matches(data,"tui.select.pageUp")) offset += height;
            else if (keys.matches(data,"tui.select.pageDown")) offset -= height;
            else if (matchesKey(data,"home")) offset = limit;
            else if (matchesKey(data,"end")) offset = 0;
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
            height = Math.max(1, Math.floor(tui.terminal.rows * .85) - 7);
            const lines = wrapTextWithAnsi(text || "Loading…", w);
            limit = Math.max(0, lines.length - height);
            offset = Math.min(offset,limit);
            const end = lines.length - offset;
            return [
              edge("╭"+"─".repeat(width-2)+"╮"),
              row(theme.fg("accent", theme.bold(`Task ${i+1}/${runs.length} · ${line(r.name)}`)) +
                "  " + status(r,theme) + theme.fg("muted", "  ·  " + line(r.model))),
              row(theme.fg("muted", line(r.prompt))),
              row(theme.fg("dim","─".repeat(w))),
              ...lines.slice(Math.max(0,end-height),end).map(row),
              row(theme.fg("dim","─".repeat(w))),
              row(theme.fg("muted", (r.result ? "Saved" : "Live") + " · Esc back · ← → task · ↑ ↓ scroll · End tail")),
              edge("╰"+"─".repeat(width-2)+"╯"),
            ];
          }
        };
      }, {overlay:true, overlayOptions:{width:"100%",maxHeight:"90%",anchor:"center"}});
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
          const label = theme.bold(line(r.name))+"  "+status(r,theme);
          const title = prefix + label;
          const left = width-visibleWidth(title)-3;
          const row = left > 5 ? title+theme.fg("dim"," · "+truncateToWidth(line(r.prompt),left)) : truncateToWidth(title,width);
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
