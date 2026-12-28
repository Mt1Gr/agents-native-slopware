import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { test } from "node:test";
import { lanesFor, runtimeFiles, select } from "../selection.mjs";

test("CI distributes each applicable suite exactly once per runtime without empty jobs", () => {
  const { files } = select();
  const lanes = lanesFor(files);
  for (const runtime of ["node", "bun"]) {
    const jobs = lanes.filter((lane) => lane.runtime === runtime);
    assert.ok(jobs.length > 1 && jobs.every((job) => job.files.length));
    assert.deepEqual(jobs.flatMap((job) => job.files).sort(), runtimeFiles(files, runtime).toSorted());
  }
  assert.deepEqual(
    lanesFor(["ci/selection"]).map((lane) => lane.runtime),
    ["node"],
  );
  assert.deepEqual(lanesFor([]), []);
});

test("Side changes cover both pickers and installation without unrelated deadlines", () => {
  const { files, web } = select(["pi/extensions/side/reference.ts", "pi/test/side/popup.mjs", "pi/README.md"]);
  assert.equal(web, false);
  assert.deepEqual(
    new Set(files),
    new Set([
      "install",
      "side/agent",
      "side/popup",
      "skill-picker/integration",
      "thread-picker/integration",
      "ui-prompt/integration",
      "ui-prompt/queue",
      "subagents/panel",
    ]),
  );
  assert.deepEqual(
    runtimeFiles(files, "bun"),
    files.filter((name) => name !== "side/agent"),
  );
});

test("task changes reach both UI extensions without making features depend on decorators", () => {
  const { files } = select(["pi/extensions/subagents/ui/panel.ts"]);
  for (const name of ["ui-transcript/scenarios", "ui-prompt/integration", "side/popup", "subagents/behavior"]) {
    assert.ok(files.includes(name), name);
  }
  const transcript = select(["pi/extensions/ui-transcript/extensions.ts"]);
  assert.ok(transcript.files.every((name) => name === "install" || name.startsWith("ui-transcript/")));
});

test("web tests, web production code and mixed Node-only changes have distinct costs", () => {
  const docs = ["README.md", "skills/github/SKILL.md", "pi/docs/web/example.png"];
  assert.equal(select(docs).web, false);
  assert.deepEqual(select(docs).files, []);
  const web = select([...docs, "pi/test/web/http.test.ts"]);
  assert.equal(web.web, true);
  assert.deepEqual(web.files, []);
  const mixed = select(["pi/test/web/http.test.ts", ".amp/plugins/pi-release.ts", "pi/test/background/setup.mjs"]);
  assert.equal(mixed.web, true);
  assert.deepEqual(new Set(mixed.files), new Set(["releases/webhook", "background/setup"]));
  assert.deepEqual(runtimeFiles(mixed.files, "bun"), []);
  const production = select(["pi/extensions/web/http.ts"]);
  assert.equal(production.web, true);
  assert.deepEqual(new Set(production.files), new Set(["install", "ui-transcript/scenarios"]));
});

test("missing history, shared inputs and unknown owners select every suite", () => {
  const all = new Set([
    "install",
    ...globSync("*/*.mjs", { cwd: new URL("../", import.meta.url) }).map((path) => path.slice(0, -4)),
  ]);
  for (const path of [
    undefined,
    "pi/test/subagents/support/pi.mjs",
    "pi/program-status.ts",
    "package-lock.json",
    "pi/extensions/web/package.json",
    ".github/workflows/pi.yml",
    "pi/extensions/new/index.ts",
    "pi/test/side/deleted.mjs",
  ]) {
    const { files, web } = select(path && ["pi/extensions/notify/index.ts", path]);
    assert.equal(web, true, path);
    assert.deepEqual(new Set(files), all, path);
  }
});
