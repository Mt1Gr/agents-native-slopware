import { fileURLToPath } from "node:url";
import { line } from "../../tui/text.ts";
import type { summary } from "../subagents/runtime/runs.ts";
import type { Activity } from "./summary.ts";

const owners = new Map([
  ["task", "subagents"],
  ["task_status", "subagents"],
  ["intercom", "intercom"],
  ["contact_supervisor", "intercom"],
  ["web_search", "web"],
  ["web_fetch", "web"],
]);

export const extensionPaths = new Map(
  Array.from(owners, ([name, owner]) => [name, fileURLToPath(new URL(`../${owner}/index.ts`, import.meta.url))]),
);

type Run = ReturnType<typeof summary>;
type Preview = Activity & { text: string; shorter?: string[]; warning?: boolean; caution?: boolean };

function taskPreview(name: string, args: Record<string, unknown>, details: unknown): Preview | undefined {
  const runs = (Array.isArray(details) ? details : [details]) as Run[];
  if (!runs.every((r) => typeof r?.id === "string" && r.id && r.name && r.state)) return;
  if (!runs.length) return { text: "No tasks" };
  const problem = (r: Run) => r.attention || r.state === "failed" || r.state === "interrupted";
  const warning = runs.some(problem);
  const first = runs[0];
  const tasks = runs.map(({ id, name, state }) => ({ id, name: line(name), state: line(state) }));
  if (name === "task" && !warning)
    return { text: `${args.resume ? "Resumed" : "Started"} ${first.name} · ${first.model}`, tasks };
  const priority = (r: Run) => (problem(r) ? 0 : r.state === "running" || r.state === "starting" ? 1 : 2);
  const ordered = runs.toSorted((a, b) => priority(a) - priority(b));
  const describe = (r: Run) =>
    problem(r) ? `${r.attention ?? r.state} · ${line(r.name)}` : `${line(r.name)} ${r.state}`;
  const counts = new Map<string, number>();
  for (const run of ordered) {
    const state = run.attention ?? run.state;
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  const important = ordered.filter((r) => priority(r) < 2);
  const active = [],
    finished = [];
  for (const [state, count] of counts) {
    if (state === "completed" || state === "stopped") finished.push(`${count} ${state}`);
    else if (state === "running" || state === "starting" || count > 1) active.push(`${count} ${state}`);
    else active.push(state);
  }
  const full = (warning ? ordered : runs).map(describe).join(" · ");
  const compact = [...important.map(describe), ...finished].join(" · ");
  const totals = [...active, ...finished].join(" · ");
  const waiting = args.action === "wait-any" || args.action === "wait-all";
  const prefix = warning ? "" : `${waiting ? args.action : args.action === "stop" ? "Stop" : "Tasks"} · `;
  const shorter = [prefix + compact, prefix + totals, totals];
  if (warning && finished.length) shorter.push(`${active.join(" · ")} +${runs.length - important.length}`);
  const preview = { text: prefix + full, shorter, warning };
  if (warning || args.action === "stop") return preview;
  if (!waiting) return { ...preview, tasks };
  const ids = runs.map((r) => r.id).sort();
  if (new Set(ids).size !== ids.length) return preview;
  if (args.ids !== undefined) {
    if (!Array.isArray(args.ids)) return preview;
    const selected = new Set(args.ids);
    if (selected.size !== ids.length || ids.some((id) => !selected.has(id))) return preview;
  }
  return { ...preview, tasks, wait: { key: JSON.stringify(ids), labels: [full, compact, totals] } };
}

export function extensionPreview(
  name: string,
  args: Record<string, unknown>,
  details: unknown,
  failed: boolean,
  output?: string,
): Preview | undefined {
  const data = (details ?? {}) as Record<string, unknown>;
  const uncertain = data.delivery === "unknown" || data.outcomeKnown === false;
  if (name === "contact_supervisor" && uncertain) return { caution: true, text: "Delivery uncertain · Supervisor" };
  const error = failed || data.error || data.delivered === false;
  if (error && name !== "intercom") return { warning: true, text: `Failed · ${name} ${line(args.action)}` };
  if (name === "task" || name === "task_status") return taskPreview(name, args, details);
  if (name === "web_search") {
    if (typeof data.count !== "number") return;
    return {
      text: `${data.count} result${data.count === 1 ? "" : "s"} · ${data.provider}${data.cached ? " · cached" : ""} · ${args.query}`,
    };
  }
  if (name === "web_fetch") {
    if (!data.title) return;
    if (data.matched === false)
      return { caution: true, text: `No match · showing page start · ${data.title}${data.cached ? " · cached" : ""}` };
    const excerpt =
      data.returnedChars !== data.totalChars ? `Excerpt ${data.returnedChars}/${data.totalChars}` : "Fetched";
    return { text: `${excerpt}${data.cached ? " · cached" : ""} · ${data.title}` };
  }
  if (data.structuredReplyParseError) return { warning: true, text: "Supervisor reply parse issue" };
  if (name === "contact_supervisor") return { text: `Supervisor · ${args.reason}` };
  const roster = data.roster as { peers: number } | undefined;
  const recipient = line(data.recipientLabel ?? args.to ?? args.cwd);
  const attachments = Array.isArray(args.attachments) ? args.attachments.length : 0;
  const parts = [];
  // Intercom 0.19 reports declined confirmation only in the result text.
  const cancelled =
    (args.action === "send" || args.action === "handover") &&
    (output === "Message cancelled by user" || output === "Handover was cancelled before delivery.");
  if (uncertain) parts.push("Delivery uncertain");
  else if (cancelled) parts.push("Cancelled");
  else if (error) {
    parts.push("Failed", `intercom ${args.action}`);
    if (typeof data.code === "string" && /^E_[A-Z0-9_]+$/.test(data.code)) parts.push(data.code);
  } else if (data.delivery === "queued") parts.push("Queued", `intercom ${args.action}`);
  else if (data.demoted) parts.push("Late reply");
  else if (args.action === "send" && data.delivered === true) parts.push("Sent");
  else parts.push(`intercom ${args.action}`);
  if (attachments) parts.push(`${attachments} attachment${attachments === 1 ? "" : "s"}`);
  if (recipient) parts.push(recipient);
  if (roster) parts.push(`${roster.peers} other session${roster.peers === 1 ? "" : "s"}`);
  return { text: parts.join(" · "), caution: uncertain, warning: Boolean(error) && !cancelled };
}
