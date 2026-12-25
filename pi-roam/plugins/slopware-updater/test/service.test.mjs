import assert from "node:assert/strict";
import { test } from "node:test";
import { updates } from "../service.ts";

test("one poll for all tabs, delayed startup, one retry then hourly", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let calls = 0;
  const service = updates({
    check: async (fetch) => {
      calls++;
      assert.equal(fetch, true);
      if (calls < 3) throw Error("offline");
      return { target: "new" };
    },
  });
  await service.refresh();
  assert.equal(calls, 0);
  for (const [ms, expected] of [
    [15000, 1],
    [120000, 2],
    [3600000, 3],
  ]) {
    assert.equal(service.delay, ms);
    t.mock.timers.tick(ms);
    await Promise.all([service.refresh(), service.refresh()]);
    assert.equal(calls, expected);
  }
  assert.equal(service.status.phase, "available");
  assert.equal(service.delay, 3600000);
});

test("one click per target, shared retry, success then idle", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const service = updates({
    check: async () => ({ target: "new" }),
    apply: async (_, install) => {
      await install();
      return true;
    },
  });
  const seen = [];
  service.listeners.add(({ phase }) => seen.push(phase));
  t.mock.timers.tick(15000);
  await service.refresh();
  let calls = 0;
  const install = async () => {
    if (++calls === 1) throw Error("offline");
  };
  await service.apply("old", install);
  await Promise.all([service.apply("new", install), service.apply("new", install)]);
  assert.equal(calls, 1);
  await service.apply("new", install);
  t.mock.timers.tick(1400);
  assert.deepEqual(seen, ["available", "updating", "retry", "updating", "updated", "idle"]);
});

test("a stale click replaces the offer, never installs a different revision", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  let target = "one";
  const service = updates({ check: async () => ({ target }), apply: async () => false });
  t.mock.timers.tick(15000);
  await service.refresh();
  target = "two";
  await service.apply("one", assert.fail);
  assert.deepEqual(service.status, { target, phase: "available" });
});

test("manual checks bypass the schedule, share one fetch and never install", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  let calls = 0;
  const service = updates({
    check: async () => {
      calls++;
      if (calls === 2) throw Error("offline");
      return { target: calls === 1 ? "" : "new" };
    },
    apply: assert.fail,
  });
  const first = service.refresh(true);
  assert.equal(service.status.phase, "checking");
  await Promise.all([first, service.refresh(true)]);
  assert.equal(calls, 1);
  assert.equal(service.status.phase, "checked");
  t.mock.timers.tick(1400);
  assert.equal(service.status.phase, "idle");
  await service.refresh();
  assert.equal(calls, 1);
  await service.refresh(true);
  assert.deepEqual(service.status, { phase: "retry", target: "" });
  await service.refresh(true);
  assert.deepEqual(service.status, { phase: "available", target: "new" });
});
