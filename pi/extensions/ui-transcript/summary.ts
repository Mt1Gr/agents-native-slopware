import { homedir } from "node:os";
import { basename, resolve, sep } from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";

type Task = { id: string; name: string; state: string };
export type Activity = {
  failure?: string;
  actions?: { name: string; path?: string }[];
  tasks?: Task[];
  wait?: { key: string; labels: string[] };
};

const nouns = new Map([
  ["edit", "edit"],
  ["write", "write"],
  ["read", "read"],
  ["script", "script"],
  ["bash", "command"],
  ["powershell", "command"],
  ["grep", "search"],
  ["find", "search"],
  ["web_search", "search"],
  ["web_fetch", "page"],
  ["ls", "listing"],
]);

export const mcpName = /^mcp__(.+?)__(.+)$/;

// Resolve once per result, never during redraw. Avoid filesystem lookups for old sessions.
export function groupAction(name: string, cwd: string, path?: string) {
  if (name === "read" && path) return { name, path };
  if ((name !== "edit" && name !== "write") || !path || path.startsWith("file://")) return { name };
  const absolute =
    path.startsWith("~/") || path.startsWith("~" + sep) ? resolve(homedir(), path.slice(2)) : resolve(cwd, path);
  return { name, path: absolute };
}

function countLabel(n: number, noun: string) {
  const plural = noun === "search" ? "searches" : `${noun}s`;
  return `${n} ${n === 1 ? noun : plural}`;
}

function actionLabels(rows: Activity[], theme: Pick<Theme, "fg">) {
  const counts = new Map<string, number>();
  const tools = new Map<string, number>();
  const files = new Set<string>();
  let knownFiles = true;
  for (const row of rows) {
    for (const { name, path } of row.actions ?? []) {
      const noun = nouns.get(name);
      if (!noun) {
        const tool = mcpName.exec(name)?.[1] ?? name;
        tools.set(tool, (tools.get(tool) ?? 0) + 1);
        continue;
      }
      counts.set(noun, (counts.get(noun) ?? 0) + 1);
      if (name !== "edit" && name !== "write") continue;
      if (path) files.add(path);
      else knownFiles = false;
    }
  }
  const muted = (text: string) => theme.fg("muted", text);
  const single = rows.length === 1 && rows[0].actions?.length === 1 && rows[0].actions[0];
  if (single && single.name === "read" && single.path) {
    return [muted(`Read ${basename(single.path) || single.path}`), muted("1 read")];
  }
  // Only name files when every mutation has a complete, successful target.
  if (knownFiles && files.size && counts.size === 1 && !tools.size) {
    const verb = counts.has("edit") ? "Edited" : "Wrote";
    const labels = [muted(`${verb} ${countLabel(files.size, "file")}`)];
    if (files.size <= 2) {
      const names = [...files].map((path) => basename(path));
      if (new Set(names).size === files.size && names.every((n) => !n.includes(","))) {
        labels.unshift(muted(`${verb} `) + theme.fg("accent", names.join(", ")));
      }
    }
    return labels;
  }
  if (!counts.size && !tools.size) return [];
  const parts = [];
  for (const noun of new Set(["edit", "write", "read", "command", ...counts.keys()])) {
    const n = counts.get(noun);
    if (n) parts.push(muted(countLabel(n, noun)));
  }
  for (const [tool, n] of tools) parts.push(muted(`${tool} × ${n}`));
  return [parts.join(theme.fg("dim", " · ")), muted(countLabel(rows.length, "call"))];
}

// Keep the failure visible even when the successful actions don't fit.
export function groupLabels(rows: Activity[], theme: Pick<Theme, "fg">) {
  const failures = rows.filter((row) => row.failure);
  if (!failures.length) return activityLabels(rows, theme);
  const labels = activityLabels(
    rows.filter((row) => row.actions?.length || row.tasks),
    theme,
  );
  const compact = theme.fg("error", `✗ ${failures.length} failed`);
  const failed = failures.length === 1 ? failures[0].failure! : compact;
  const sep = theme.fg("dim", " · ");
  return [
    ...labels.map((label) => label + sep + failed),
    ...labels.map((label) => label + sep + compact),
    failed,
    compact,
    theme.fg("error", "✗"),
  ];
}

function activityLabels(rows: Activity[], theme: Pick<Theme, "fg">) {
  const labels = actionLabels(rows, theme);
  const tasks = new Map<string, Task>();
  for (const row of rows) for (const task of row.tasks ?? []) tasks.set(task.id, task);
  if (!tasks.size) return labels;

  const muted = (text: string) => theme.fg("muted", text);
  const sep = theme.fg("dim", " · ");
  const latest = [...tasks.values()];
  const full = latest.map((t) => muted(`${t.name} ${t.state}`)).join(sep);
  const active = latest.filter((t) => t.state === "running" || t.state === "starting");
  const state = new Set(active.map((t) => t.state)).size === 1 ? active[0].state : "active";
  const compact = active.length ? muted(`${active.length} ${state}`) : muted(countLabel(tasks.size, "task"));
  const last = rows.at(-1)!;
  if (!labels.length && last.wait && last.tasks?.length === tasks.size) {
    const checks = rows.filter((row) => row.wait?.key === last.wait?.key).length;
    if (checks > 1) return [...last.wait.labels.map((status) => muted(`${checks} checks · ${status}`)), compact];
  }
  if (!labels.length) return [full, compact];
  if (active.length) return [labels[0] + sep + full, ...labels.map((label) => compact + sep + label), compact];
  return [...labels.flatMap((label) => [label + sep + full, label + sep + compact]), ...labels];
}
