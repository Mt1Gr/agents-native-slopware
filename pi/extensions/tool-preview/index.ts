import { createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition,
  type BashToolDetails, type CodemodeToolDetails, type ExtensionAPI,
  type MessageEndEvent, type ReadToolDetails, type Theme, type ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Box, Container, HStack, MouseRegion, Text, TruncatedText, truncateToWidth, visibleWidth, type Component } from "@earendil-works/pi-tui";

type Call = CodemodeToolDetails["calls"][number];
type Result = Parameters<NonNullable<ToolRenderers["renderResult"]>>[0];
type Context = Parameters<NonNullable<ToolRenderers["renderCall"]>>[2];

export function eligible(result: Result) {
  const details = result.details as CodemodeToolDetails | undefined;
  if (!Array.isArray(details?.calls) || details.fullOutputPath !== undefined) return;
  if (result.content.some(block => block.type !== "text")) return;
  if (details.calls.every(c => (c?.status === "error" || (c?.status === "ok" && c.error === undefined)) && c.cost === undefined &&
    typeof c.name === "string" && c.name && typeof c.args === "string")) return details.calls;
}

const verbs = new Map([["edit", "Edited"], ["write", "Wrote"], ["read", "Read"], ["bash", "Ran"]]);

type Action = Pick<Call, "name" | "args">;

function target(call: Action) {
  // Pi's argument preview may end in the middle of a JSON string.
  let args;
  try { args = JSON.parse(call.args); } catch { return; }
  return safeTarget(call.name, args);
}

function safeTarget(name: string, args: unknown) {
  if (!args || typeof args !== "object") return;
  const {command, file_path, path} = args as Record<string, unknown>;
  const value = name === "bash" ? command : path ?? file_path;
  if (typeof value !== "string" || value !== value.trim()) return;
  if (name !== "bash" && value.startsWith("@")) return;
  // Only ordinary spaces are unambiguous. The middle dot separates actions.
  if (/[·\p{Cc}\p{Cf}]|[^\S ]/u.test(value)) return;
  return value;
}

function successes(calls: Action[], theme: Theme) {
  const title = (text: string) => theme.fg("muted", text);
  if (!calls.length) return [title("1 script")];
  const counts = new Map<string, number>();
  for (const {name} of calls) counts.set(name, (counts.get(name) ?? 0) + 1);
  const parts: string[] = [];
  const compact: string[] = [];
  for (const name of new Set([...verbs.keys(), ...counts.keys()])) {
    const n = counts.get(name);
    if (!n) continue;
    const verb = verbs.get(name);
    const showTarget = calls.length === 1 || name === "edit" || name === "write";
    const path = n === 1 && verb && showTarget && target(calls.find(call => call.name === name)!);
    const noun = name === "bash" ? "command" : name;
    const count = title(verb ? `${n} ${noun}${n === 1 ? "" : "s"}` : n === 1 ? name : `${name} × ${n}`);
    compact.push(count);
    parts.push(path ? title(`${verb} ${name === "bash" ? path : path.split("/").pop() || path}`) : count);
  }
  const sep = theme.fg("dim", " · ");
  return [parts.join(sep), compact.join(sep), title(`${calls.length} action${calls.length === 1 ? "" : "s"}`)];
}

function failure(first: Call | undefined, theme: Theme) {
  const title = (text: string) => theme.fg("error", theme.bold(text));
  if (!first) return [title("Script failed")];
  const tool = first.name === "bash" ? "Command" : verbs.has(first.name) ? first.name[0].toUpperCase() + first.name.slice(1) : first.name;
  const label = `${tool} failed`;
  const value = verbs.has(first.name) && target(first);
  const lines = [title(label)];
  if (value) lines.unshift(title(label + ": ") + theme.fg("toolTitle", value));
  return lines;
}

function timeline(calls: Call[], scriptFailed: boolean, theme: Theme, scriptMs?: number) {
  const rows: {full: string; short: string}[] = [];
  const failedTargets = new Set<string>();
  let failed = 0, passed = 0;
  for (const call of calls) {
    const error = call.status === "error";
    if (rows.length === 8) {
      if (error) failed++;
      else passed++;
      continue;
    }
    const value = verbs.has(call.name) && target(call);
    const key = value && `${call.name}:${value}`;
    if (!error && (!key || !failedTargets.has(key))) {
      passed++;
      continue;
    }
    if (error && key) failedTargets.add(key);
    const mark = error ? theme.fg("error", "✗ ") : theme.fg("success", "✓ ");
    const short = "  " + mark + theme.fg("muted", call.name);
    rows.push({short, full: value ? short + "  " + theme.fg("toolTitle", value) : short});
  }
  if (scriptFailed) rows.push({full: theme.fg("error", "  ✗ Script failed"), short: theme.fg("error", "  ✗ script")});
  if (failed || passed) {
    const counts = [failed && `${failed} more failure${failed === 1 ? "" : "s"}`, passed && `${passed} other success${passed === 1 ? "" : "es"}`];
    const compact = [failed && `✗ ${failed}`, passed && `✓ ${passed}`];
    const color = failed ? "error" : "muted";
    rows.push({
      full: theme.fg(color, "  … " + counts.filter(Boolean).join(", ")),
      short: theme.fg(color, "  … " + compact.filter(Boolean).join("  ")),
    });
  }
  const title = theme.fg("toolTitle", theme.bold("codemode"));
  const time = scriptMs === undefined ? "" : ` ${(scriptMs / 1000).toFixed(1)}s`;
  return (width: number) => {
    const room = width - visibleWidth(title);
    const header = time && room >= time.length ? title + theme.fg("muted", time.padStart(room)) : title;
    return [truncateToWidth(header, width), ...rows.map(({full, short}) =>
      visibleWidth(full) <= width ? full : truncateToWidth(short, width))];
  };
}

function summaryLine(lines: string[], mark: string) {
  return (width: number) => {
    const text = lines.find(line => visibleWidth(mark + line) <= width) ?? lines.at(-1)!;
    return [truncateToWidth(mark + text, width)];
  };
}

function preview(calls: Call[], scriptFailed: boolean, theme: Theme, scriptMs?: number) {
  const failed = scriptFailed || calls.some(call => call.status === "error");
  if (failed && calls.length + Number(scriptFailed) > 1) return timeline(calls, scriptFailed, theme, scriptMs);
  return failed ? summaryLine(failure(calls[0], theme), theme.fg("error", "✗ "))
    : summaryLine(successes(calls, theme), theme.fg("muted", "▸ "));
}

function directPreview(name: string, result: Result, theme: Theme, ctx: Context) {
  const details = result.details as (ReadToolDetails & BashToolDetails) | undefined;
  if (ctx.isError || details?.truncation?.truncated || details?.imageUnsupportedByModel ||
    details?.fullOutputPath || details?.fullOutputError || result.content.some(block => block.type !== "text")) return;
  const mark = theme.fg("muted", "▸ ");
  if (name === "read") {
    // Pi already knows how to label resources, skills, docs and line ranges.
    const header = new HStack([
      {component:new Text(mark, 0, 0), basis:2, shrink:0},
      {component:ctx.state.toolPreviewCall, basis:0, grow:1},
    ]);
    return (width: number) => header.render(width);
  }
  const value = safeTarget(name, ctx.args);
  const count = `1 ${name === "bash" ? "command" : name}`;
  return summaryLine([theme.fg("muted", value ? `${verbs.get(name)} ${value}` : count), theme.fg("muted", count)], mark);
}

type Row = {actions?: Action[]; group?: Row[]; openGroup?: Row[]; globalExpanded?: boolean; invalidate: () => void};

function pending(name: string, ctx: Context, theme: Theme, calls: Call[] = []) {
  const failed = calls.find(c => c.status === "error");
  const active = calls.find(c => c.status === "running");
  const tool = active?.name ?? name;
  const value = active ? target(active) : ctx.executionStarted && safeTarget(name, ctx.args);
  const verb = tool === "bash" ? "Running" : tool === "edit" ? "Editing" : tool === "write" ? "Writing" : "Reading";
  const text = value && verbs.has(tool) ? `${verb} ${value}` : "Working…";
  const line = failed ? theme.fg("error", `✗ ${failed.name} failed`) + (active ? ` · ${text}` : "")
    : theme.fg("muted", `▸ ${text}`);
  return new TruncatedText(line, ctx.outputPad);
}

function actionGroups(pi: ExtensionAPI, restored: WeakSet<object>) {
  // Provider IDs can repeat. Pi passes each block's argument object to its renderer.
  // If a host copies the arguments, the row simply stays independent.
  const runs = new WeakMap<object, object[]>();
  const rows = new WeakMap<object, WeakRef<Row>>();
  function join(run: object[]) {
    // Empty actions separate runs (failure, opaque script or individually expanded row).
    // Don't fold a run while a sibling is still streaming.
    let members: Row[] | undefined = [];
    for (const key of run) {
      const row = rows.get(key)?.deref();
      if (row) row.group = undefined;
      if (row?.actions?.length === 0) {
        members = [];
      } else if (!row?.actions) {
        for (const member of members ?? []) member.group = undefined;
        members = undefined;
      } else if (members) {
        members.push(row);
        row.group = members;
      }
    }
  }
  function index(message: MessageEndEvent["message"], replay = false) {
    if (message.role !== "assistant") return;
    const batches: object[][] = [[]];
    for (const block of message.content) {
      if (block.type !== "toolCall" || !block.arguments || typeof block.arguments !== "object") {
        batches.push([]);
        continue;
      }
      if (replay) restored.add(block.arguments);
      if (block.name === "read" || block.name === "codemode") batches.at(-1)!.push(block.arguments);
      else batches.push([]);
    }
    for (const run of batches) {
      if (run.length < 2) continue;
      for (const args of run) runs.set(args, run);
      join(run);
    }
  }
  pi.on("message_end", ({message}) => index(message));
  // /reload can rebuild the components before session_start.
  pi.on("session_start", (_, ctx) => {
    for (const entry of ctx.sessionManager.getBranch()) if (entry.type === "message") index(entry.message, true);
  });
  return (args: unknown, row: Row, actions: Action[]) => {
    if (!args || typeof args !== "object" || row.actions === actions) return;
    row.actions = actions;
    rows.set(args, new WeakRef(row));
    const run = runs.get(args);
    if (run) join(run);
  };
}

function groupClick(component: Component, row: Row) {
  return new MouseRegion(component, event => {
    const members = row.openGroup ?? row.group;
    if (event.type !== "click" || event.button !== "left" || !members || members.length < 2) return;
    // Keep the click target stable if a neighboring row finishes while this group is open.
    const open = row.openGroup ? undefined : members;
    for (const member of members) member.openGroup = open;
    for (const member of members) member.invalidate();
    return {handled:true};
  });
}

export default function toolPreview(pi: ExtensionAPI) {
  const restored = new WeakSet<object>();
  const track = actionGroups(pi, restored);
  let toolsExpanded = () => false;
  pi.on("session_start", (_, {ui}) => { toolsExpanded = () => ui.getToolsExpanded(); });
  const cwd = process.cwd();
  const files = [createReadToolDefinition(cwd), createWriteToolDefinition(cwd), createEditToolDefinition(cwd)];
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if ((!verbs.has(name) && name !== "codemode") || !base?.renderCall || !base.renderResult) return base;
    const native = files.find(tool => tool.name === name);
    if (native && (base.renderCall !== native.renderCall || base.renderResult !== native.renderResult)) return base;
    if (base.renderShell === "self" && name !== "edit") return base;
    // Bash creates fresh renderer closures for each definition.
    if (name === "bash" && pi.getAllTools().find(tool => tool.name === name)?.sourceInfo.source !== "builtin") return base;
    const {renderCall, renderResult} = base;
    return {
      renderShell:"self",
      renderCall(args, theme, ctx) {
        const {state} = ctx;
        // Native headers prefer the legacy alias, but execution uses path.
        if (native && args && typeof args === "object" && "file_path" in args && "path" in args) {
          args = {...args, file_path:args.path};
        }
        // Pi starts terminal rows before execution. Export starts with an
        // already-running call and renders each slot separately, without a box.
        if (!state.toolPreviewRow && ctx.executionStarted && ctx.isPartial) return renderCall(args, theme, ctx);
        const row: Row = state.toolPreviewRow ??= {invalidate:ctx.invalidate};
        // A click can close individual rows while Pi still has expand-all on.
        const globalExpanded = toolsExpanded();
        if (ctx.expanded || row.globalExpanded !== globalExpanded) row.openGroup = undefined;
        row.globalExpanded = globalExpanded;
        const call = renderCall(args, theme, {...ctx, expanded:ctx.expanded || !!row.openGroup, lastComponent:state.toolPreviewCall});
        state.toolPreviewCall = call;
        if (ctx.isPartial && !ctx.expanded && !row.openGroup) {
          const view = ctx.lastComponent instanceof Container ? ctx.lastComponent : new Container();
          view.clear();
          // Pi leaves a restored call partial when no result was saved.
          view.addChild(!ctx.executionStarted && ctx.args && typeof ctx.args === "object" && restored.has(ctx.args)
            ? new TruncatedText(theme.fg("muted", "▸ No result recorded"), ctx.outputPad)
            : pending(name, ctx, theme));
          state.toolPreviewView = view;
          return view;
        }
        const bg = ctx.isPartial ? "toolPendingBg" : ctx.isError ? "toolErrorBg" : "toolSuccessBg";
        const view = base.renderShell === "self" ? new Container() : new Box(ctx.outputPad, 1, text => theme.bg(bg, text));
        view.addChild(call);
        state.toolPreviewView = view;
        return row.openGroup ? groupClick(view, row) : view;
      },
      renderResult(result, options, theme, ctx) {
        const {state} = ctx;
        const row: Row = state.toolPreviewRow;
        if (!row) return renderResult(result, options, theme, ctx);
        const expanded = ctx.expanded || !!row.openGroup;
        // Pi needs the final result to stop its progress timer even when we show a summary.
        const detail = renderResult(result, {...options, expanded}, theme, {...ctx, expanded, lastComponent:state.toolPreviewResult});
        state.toolPreviewResult = detail;
        const view: Box | Container = state.toolPreviewView;
        if (ctx.isPartial && !expanded) {
          if (name === "codemode") {
            view.clear();
            view.addChild(pending(name, ctx, theme, (result.details as CodemodeToolDetails | undefined)?.calls));
          }
          return ctx.lastComponent instanceof Container ? ctx.lastComponent : new Container();
        }
        let render;
        if (!ctx.isPartial && name === "codemode") {
          const calls = expanded ? undefined : eligible(result);
          if (calls) render = preview(calls, ctx.isError, theme, ctx.durationMs);
          const groupable = calls && !ctx.isError && calls.every(c => verbs.has(c.name) && c.status === "ok");
          track(ctx.args, row, groupable ? calls : []);
        } else if (!ctx.isPartial) {
          if (!expanded) render = directPreview(name, result, theme, ctx);
          if (name === "read") track(ctx.args, row, render ? [{name, args:"{}"}] : []);
        }
        if (!render) {
          view.addChild(detail);
          return new Container();
        }
        view.clear();
        let cachedGroup: Row[] | undefined;
        let grouped = render;
        const summary: Component = {
          invalidate() { cachedGroup = undefined; },
          render(width) {
            const members = row.group;
            if (!members || members.length === 1) return render(width);
            if (members[0] !== row) return [];
            if (members !== cachedGroup) {
              cachedGroup = members;
              grouped = summaryLine(successes(members.flatMap(r => r.actions!), theme), theme.fg("muted", "▸ "));
            }
            return grouped(width);
          },
        };
        if (!ctx.outputPad) return groupClick(summary, row);
        const box = new Box(ctx.outputPad, 0);
        box.addChild(summary);
        return groupClick(box, row);
      },
    };
  });
}
