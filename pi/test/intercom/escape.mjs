// Strict probes for https://github.com/nicobailon/pi-intercom/pull/241.
// Press real Escape instead of simulating it with SDK clearQueue() and abort().
import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../subagents/support/pi.mjs";
import { receiver } from "./support/receiver.mjs";

for (const retry of [false, true])
  for (const humanFirst of [false, true])
    test(`Escape during ${retry ? "retry" : "generation"} preserves ${humanFirst ? "human-first" : "default"} messages without starting a turn`, async (t) => {
      const pi = await receiver(t, { retry, humanFirst });
      const expected = ["BEFORE_ESCAPE"];
      assert.ok(pi.send("BEFORE_ESCAPE").delivered);
      // The upstream comparison CLI predates the local --follow-up option.
      if (!process.env.PI_TEST_INTERCOM) {
        assert.ok(pi.send("DEFERRED_ESCAPE", "--follow-up").delivered);
        expected.push("DEFERRED_ESCAPE");
      }
      if (retry) {
        pi.start.fail(503);
        await until("retry wait", () => /retrying/i.test(pi.pane()));
      }
      assert.equal(pi.queue.length, 0, "receiver started a turn before Escape");
      pi.keys("Escape");
      await until("abort confirmed", () => /operation aborted|retry cancelled/i.test(pi.pane()));
      await pi.quiet();
      pi.keys("Check after abort", "Enter");
      const turn = await pi.next();
      assert.match(turn.input, /Check after abort/);
      assert.deepEqual(JSON.stringify(turn.messages).match(/BEFORE_ESCAPE|DEFERRED_ESCAPE/g), expected);
      turn.say("Checked.");
      await pi.quiet();
    });
