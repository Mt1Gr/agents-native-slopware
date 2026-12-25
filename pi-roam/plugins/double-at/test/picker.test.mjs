import assert from "node:assert/strict";
import { test } from "node:test";
import { cutoff, groupsFor } from "../groups.ts";

function session(name, project, touchedAt, attention = "none") {
  const path = [{ workspace: "root", name: "Root" }];
  if (project) path.push({ workspace: project, name: project });
  path.push({ workspace: name, name });
  return { workspace: name, name, path, activity: { touchedAt, attention } };
}

const rows = [
  session("Notes", null, 65),
  session("Desktop", "Dotfiles", 80),
  session("Latest", "Here", 55),
  session("Earlier", "Here", 52),
  session("Busy", "Here", 1, "working"),
  session("Old title", "Archives", 2),
  session("", "Here", 92),
  session("Current", "Here", 92),
];
const where = { session: "Current", workspace: "Current" };
const titles = (groups) => groups.map((group) => [group.name, group.entries.map(({ row }) => row.name)]);

test("current parent first even when own row arrives last, then recent projects", () => {
  const groups = groupsFor(rows, where, "", 50);
  assert.deepEqual(titles(groups), [
    ["Here", ["Busy", "Latest", "Earlier"]],
    ["Dotfiles", ["Desktop"]],
    ["", ["Notes"]],
  ]);
  assert.equal(groups[0].entries[0].working, true);
  const idle = rows.map((r) => (r.name === "Busy" ? session("Busy", "Here", 1) : r));
  assert.deepEqual(titles(groupsFor(idle, where, "", 50))[0], ["Here", ["Latest", "Earlier"]]);
});

test("search includes older titles and project names, not the current session", () => {
  for (const q of ["title", "ARCHIVES"]) {
    assert.deepEqual(titles(groupsFor(rows, where, q, 50)), [["Archives", ["Old title"]]]);
  }
  assert.deepEqual(groupsFor(rows, where, "current", 50), []);
  assert.equal(groupsFor(rows, { workspace: "root" }, "", 50)[0].id, "root");
});

test("Monday reaches local Friday midnight; otherwise a rolling day", () => {
  assert.equal(cutoff(new Date(2026, 2, 9, 14)), new Date(2026, 2, 6).getTime());
  const now = new Date(2026, 2, 10, 9);
  assert.equal(cutoff(now), now.getTime() - 86400000);
});
