import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, Text, truncateToWidth } from "@earendil-works/pi-tui";
import type { summary } from "../runtime/runs.ts";

export type { Run } from "../runtime/runs.ts";
// biome-ignore lint/suspicious/noControlCharactersInRegex: Remove terminal controls while preserving newlines.
export const clean = (s: string) => stripTerminalSequences(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, " ");
export const line = (s: string) => clean(s).replace(/\s+/gu, " ").trim();

type Item = ReturnType<typeof summary>;

// Keep the full tool payload for the model and expanded view, not every chat row.
export function compact(items: Item[]) {
  return items
    .map((r) =>
      [
        r.name,
        r.attention ?? r.state,
        truncateToWidth(line(r.text ?? r.contact?.message ?? r.contact?.interview?.title ?? r.tool ?? r.model), 90),
      ].join(" · "),
    )
    .join("\n");
}

export function taskResult(
  result: { details?: Item | Item[] | { requestId: string }; content: { type: string; text?: string }[] },
  { expanded }: { expanded: boolean },
  theme: Theme,
) {
  const data = result.details;
  if (data && "requestId" in data && !expanded) return new Text(theme.fg("muted", "Reply recorded"), 0, 0);
  const items = Array.isArray(data) ? data : data && "id" in data ? [data] : undefined;
  if (!items || expanded) {
    return new Text(clean(result.content.map((c) => c.text ?? "").join("\n")), 0, 0);
  }
  const visible = items.slice(-4);
  const extra = items.length > visible.length ? " · +" + (items.length - visible.length) + " more" : "";
  return new Text(theme.fg("muted", compact(visible) || "No tasks") + extra, 0, 0);
}
