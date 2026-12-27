import { sessionFile, type Run } from "../runtime/runs.ts";

export const historyRow = Symbol("Earlier in this session");
type Selection = string | typeof historyRow | undefined;

type SessionList = {
  inventory: Run[];
  expiryReference: number;
  runs: Run[];
  activeCount: number;
  currentCount: number;
  selected: Selection;
  readonly selectionIndex: number;
};

export function sessionList(inventory: Run[], expiryReference: number, previous?: Selection): SessionList {
  // Walk newest first so a selection follows the latest run of its session.
  const latest = new Map<string, Run>();
  let selected: Selection;

  const active: Run[] = [],
    recent: Run[] = [],
    older: Run[] = [];
  for (let i = inventory.length - 1; i >= 0; i--) {
    const run = inventory[i];
    const key = sessionFile(run) ?? run.id;
    if (run.id === previous) selected = latest.get(key)?.id ?? run.id;
    if (latest.has(key)) continue;
    latest.set(key, run);
    if (!run.result) active.push(run);
    else if (expiryReference - run.result.ended < 30_000) recent.push(run);
    else older.push(run);
  }
  if (previous === historyRow && older.length) selected = historyRow;
  return {
    inventory,
    expiryReference,
    selected,
    runs: [...active.reverse(), ...recent, ...older],
    activeCount: active.length,
    currentCount: active.length + recent.length,
    get selectionIndex(): number {
      if (!this.selected) return -1;
      if (this.selected === historyRow) return this.currentCount;
      return this.runs.findIndex((run) => run.id === this.selected);
    },
  };
}

export function visibleRows(list: SessionList, expanded: boolean, limit: number): (Run | typeof historyRow)[] {
  const { runs, activeCount, currentCount, selectionIndex } = list;
  // Even a one-row terminal must have room for the selection.
  const pinned = Math.min(activeCount, limit - 1);
  const slots = limit - pinned;
  const start = Math.max(pinned, selectionIndex + 1 - slots);
  const live = runs.slice(0, pinned);
  if (!expanded && currentCount < runs.length && start + slots > currentCount) {
    return [...live, ...runs.slice(start, currentCount), historyRow];
  }
  return [...live, ...runs.slice(start, start + slots)];
}
