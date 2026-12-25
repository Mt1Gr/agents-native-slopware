import type { RolePlaceRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { rankLabel, type MentionWhere } from "@earendil-works/pi-roam/v1/mentions";

export function cutoff(now: Date) {
  if (now.getDay() !== 1) return now.getTime() - 24 * 60 * 60 * 1000;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3).getTime();
}

type Entry = { row: RolePlaceRow; score: number; working: boolean; touched: number };
type Group = { id: WorkspaceId; name: string; latest: number; entries: Entry[] };

export function groupsFor(rows: readonly RolePlaceRow[], where: MentionWhere, input: string, since: number) {
  const query = input.trim();
  const groups = new Map<WorkspaceId, Group>();
  let current = where.workspace;
  for (const row of rows) {
    const parent = row.path.at(-2);
    if (!parent) continue;
    if (row.workspace === where.session) {
      current = parent.workspace;
      continue;
    }
    if (!row.name) continue;
    const working = row.activity?.attention === "working";
    const touched = row.activity?.touchedAt ?? 0;
    if (!query && !working && touched < since) continue;
    const name = row.path.length === 2 ? "" : parent.name;
    const score = query ? Math.max(rankLabel(query, row.name), rankLabel(query, name)) : 0;
    if (query && score < 50) continue;
    let group = groups.get(parent.workspace);
    if (!group) {
      group = { id: parent.workspace, name, latest: 0, entries: [] };
      groups.set(group.id, group);
    }
    group.latest = Math.max(group.latest, touched);
    group.entries.push({ row, working, touched, score });
  }
  for (const group of groups.values()) {
    group.entries.sort(
      (a, b) => Number(b.working) - Number(a.working) || b.score - a.score || b.touched - a.touched,
    );
  }
  return [...groups.values()].sort(
    (a, b) => Number(b.id === current) - Number(a.id === current) || b.latest - a.latest,
  );
}
