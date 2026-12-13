import type { CodemodeToolDetails, ExtensionAPI, Theme, ToolRenderers } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

type Call = CodemodeToolDetails["calls"][number];
type Result = Parameters<NonNullable<ToolRenderers["renderResult"]>>[0];

export function eligible(result: Result) {
  const details = result.details as CodemodeToolDetails | undefined;
  if (!Array.isArray(details?.calls) || details.fullOutputPath !== undefined) return;
  if (result.content.some(block => block.type !== "text")) return;
  if (details.calls.every(c => c?.status === "ok" && c.cost === undefined && c.error === undefined &&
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

function timing(calls: Call[]) {
  if (!calls.length) return "";
  // Calls can overlap, so their sum isn't elapsed script time.
  let longest = 0;
  for (const {durationMs} of calls) {
    if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) return "";
    longest = Math.max(longest, durationMs);
  }
  const seconds = longest < 50 ? "<0.1" : (longest / 1000).toFixed(1);
  return `${calls.length > 1 ? " max " : " "}${seconds}s`;
}

function summary(calls: Call[], width: number, theme: Theme) {
  const title = (text: string) => theme.fg("toolTitle", theme.bold(text));
  if (!calls.length) return title("1 script");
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
  const text = parts.join(sep);
  if (visibleWidth(text) <= width) return text;
  const short = compact.join(sep);
  return visibleWidth(short) <= width ? short : title(`${calls.length} action${calls.length === 1 ? "" : "s"}`);
}

// Enable only one replacement for the collapsed Code Mode preview. next() can be another extension.
export default function activity(pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (name !== "codemode" || !base?.renderCall || !base.renderResult || base.renderShell === "self") return base;
    const {renderCall, renderResult} = base;
    return {
      renderCall(args, theme, ctx) {
        const {state} = ctx;
        const call = renderCall(args, theme, {...ctx, lastComponent:state.activityCall});
        state.activityCall = call;
        return {
          invalidate: () => call.invalidate(),
          handleMouse: event => call.handleMouse?.(event),
          render: width => state.activityCollapsed ? [] : call.render(width),
        };
      },
      renderResult(result, options, theme, ctx) {
        const {state} = ctx;
        // Pi needs the final result to stop its progress timer even when we show a summary.
        const detail = renderResult(result, options, theme, {...ctx, lastComponent:state.activityResult});
        state.activityResult = detail;
        const calls = ctx.expanded || ctx.isPartial || ctx.isError ? undefined : eligible(result);
        state.activityCollapsed = !!calls;
        if (!calls) return detail;
        const time = timing(calls);
        return {
          invalidate() {},
          render(width) {
            const line = (suffix: string) => theme.fg("success", "✓ ") + summary(calls, width - 4 - suffix.length, theme)
              + theme.fg("dim", " …") + theme.fg("muted", suffix);
            const timed = line(time);
            return [visibleWidth(timed) <= width ? timed : truncateToWidth(line(""), width)];
          },
        };
      },
    };
  });
}
