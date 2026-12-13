import type { CodemodeToolDetails, ExtensionAPI, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Call = CodemodeToolDetails["calls"][number];
type Result = Parameters<NonNullable<ToolRenderers["renderResult"]>>[0];

export function eligible(result: Result) {
  const details = result.details as CodemodeToolDetails | undefined;
  if (!Array.isArray(details?.calls) || details.fullOutputPath !== undefined) return;
  if (result.content.some(block => block.type !== "text")) return;
  if (details.calls.every(c => (c?.status === "error" || (c?.status === "ok" && c.error === undefined)) && c.cost === undefined &&
    typeof c.name === "string" && c.name && typeof c.args === "string")) return details.calls;
}

const verbs = new Map([["edit", "Edited"], ["write", "Wrote"], ["read", "Read"], ["bash", "Ran"]]);

function target(call: Call) {
  // Pi's argument preview may end in the middle of a JSON string.
  let args;
  try { args = JSON.parse(call.args); } catch { return; }
  const value = call.name === "bash" ? args?.command : args?.path;
  if (typeof value !== "string" || value !== value.trim()) return;
  if (call.name !== "bash" && value.startsWith("@")) return;
  // Only ordinary spaces are unambiguous. The middle dot separates actions.
  if (/[·\p{Cc}\p{Cf}]|[^\S ]/u.test(value)) return;
  return value;
}

function timing(calls: Call[], scriptMs?: number) {
  // Calls can overlap, so their sum isn't elapsed script time.
  let longest = 0;
  for (const {durationMs} of calls.length ? calls : [{durationMs: scriptMs}]) {
    if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return "";
    longest = Math.max(longest, durationMs);
  }
  const seconds = longest < 50 ? "<0.1" : (longest / 1000).toFixed(1);
  return `${calls.length > 1 ? " max " : " "}${seconds}s`;
}

function successes(calls: Call[], theme: Theme) {
  const title = (text: string) => theme.fg("toolTitle", theme.bold(text));
  if (!calls.length) return [title("1 script")];
  const counts = new Map<string, number>();
  for (const {name} of calls) counts.set(name, (counts.get(name) ?? 0) + 1);
  const parts: string[] = [];
  const compact: string[] = [];
  for (const name of new Set([...verbs.keys(), ...counts.keys()])) {
    const n = counts.get(name);
    if (!n) continue;
    const verb = verbs.get(name);
    const path = n === 1 && verb && target(calls.find(call => call.name === name)!);
    const noun = name === "bash" ? "command" : name;
    const count = title(verb ? `${n} ${noun}${n === 1 ? "" : "s"}` : n === 1 ? name : `${name} × ${n}`);
    compact.push(count);
    parts.push(path ? `${title(verb)} ${theme.fg(name === "bash" ? "toolOutput" : "accent", path)}` : count);
  }
  const sep = theme.fg("dim", " · ");
  return [parts.join(sep), compact.join(sep), title(`${calls.length} action${calls.length === 1 ? "" : "s"}`)];
}

function failures(errors: Call[], scriptFailed: boolean, theme: Theme) {
  const title = (text: string) => theme.fg("error", theme.bold(text));
  if (!errors.length) return [title("Script failed")];
  const first = errors[0];
  const tool = first.name === "bash" ? "Command" : verbs.has(first.name) ? first.name[0].toUpperCase() + first.name.slice(1) : first.name;
  const label = errors.length > 1 ? `${errors.length} calls failed` : `${tool} failed`;
  const value = verbs.has(first.name) && target(first);
  const prefix = scriptFailed ? title("Script failed") + theme.fg("dim", " · ") : "";
  const lines = [prefix + title(label)];
  if (value) lines.unshift(prefix + title(label + ": ") + theme.fg("toolTitle", value));
  if (scriptFailed) lines.push(title("Script failed"));
  return lines;
}

function preview(calls: Call[], scriptFailed: boolean, theme: Theme, scriptMs?: number) {
  const ok = calls.filter(c => c.status === "ok");
  const errors = calls.filter(c => c.status === "error");
  if (!ok.length || (!errors.length && !scriptFailed)) {
    const line = block(calls, scriptFailed, theme, scriptMs);
    return (width: number) => [line(width)];
  }

  // Keep one native expansion target, with the first observed outcome on top.
  const success = block(ok, false, theme);
  const failure = block(errors, scriptFailed, theme, scriptMs);
  return (width: number) => {
    const good = theme.bg("toolSuccessBg", success(width));
    const bad = theme.bg("toolErrorBg", failure(width));
    return calls[0].status === "ok" ? [good, "", bad] : [bad, "", good];
  };
}

function block(calls: Call[], scriptFailed: boolean, theme: Theme, scriptMs?: number) {
  const failed = scriptFailed || calls[0]?.status === "error";
  const time = timing(calls, scriptMs);
  const mark = failed ? theme.fg("error", "✗ ") : theme.fg("success", "✓ ");
  const label = theme.fg("muted", "codemode") + theme.fg("dim", " · ");
  const lines = failed ? failures(calls, scriptFailed, theme) : successes(calls, theme);
  const end = theme.fg("dim", " …");
  return (width: number) => {
    // Prefer a complete failed target to a timestamp or a generic count.
    let fallback;
    for (const text of lines) {
      for (const prefix of [label, ""]) {
        const line = mark + prefix + text + end;
        const room = width - visibleWidth(line);
        if (room < 0) continue;
        if (time && room >= time.length) return line + theme.fg("muted", time.padStart(room));
        if (!time || failed || prefix) return line;
        fallback ??= line;
      }
    }
    return fallback ?? truncateToWidth(mark + lines.at(-1) + end, width);
  };
}

// Enable only one replacement for the collapsed Code Mode preview. next() can be another extension.
export default function toolPreview(pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (name !== "codemode" || !base?.renderCall || !base.renderResult || base.renderShell === "self") return base;
    const {renderCall, renderResult} = base;
    return {
      renderCall(args, theme, ctx) {
        const {state} = ctx;
        const call = renderCall(args, theme, {...ctx, lastComponent:state.toolPreviewCall});
        state.toolPreviewCall = call;
        return {
          invalidate: () => call.invalidate(),
          handleMouse: event => call.handleMouse?.(event),
          render: width => state.toolPreviewCollapsed ? [] : call.render(width),
        };
      },
      renderResult(result, options, theme, ctx) {
        const {state} = ctx;
        // Pi needs the final result to stop its progress timer even when we show a summary.
        const detail = renderResult(result, options, theme, {...ctx, lastComponent:state.toolPreviewResult});
        state.toolPreviewResult = detail;
        const calls = ctx.expanded || ctx.isPartial ? undefined : eligible(result);
        state.toolPreviewCollapsed = !!calls;
        if (!calls) return detail;
        return {
          invalidate() {},
          render: preview(calls, ctx.isError, theme, ctx.durationMs),
        };
      },
    };
  });
}
