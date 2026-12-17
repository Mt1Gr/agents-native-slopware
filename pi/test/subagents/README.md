# Subagents tests

Run `npm test` from the repository root. For the full suite including
wall-clock deadlines, run from `pi/`:

```sh
out=$(mktemp -d)
PI_TASK_EVIDENCE="$out" PI_TASK_LONG=1 \
  node --test --test-reporter=spec test/subagents/*.mjs
echo "Turn traces: $out"
```

The full run takes about three minutes. The test driver uses a scripted
localhost model endpoint, not a paid model or a human operator. Pi's
interactive runtimes, tools, session files, tmux processes and timers are
real. Each scenario uses private tmux sockets and temporary Pi storage.
The bundled Intercom test uses a separate broker directory and routing scope.

Use `PI_TASK_LONG=fast` to run the same cases as push and PR checks. Only the
silent-model case loads `support/clock.ts` in the parent and child. It advances
their timestamps at 3× speed while leaving heartbeat intervals and the test
driver's clock alone. Nightly and manual runs use `PI_TASK_LONG=1`.

- `test/subagents/behavior.mjs` and `test/subagents/timers.mjs` go through the public tool
  interface. Neither imports the extension or writes task state. To prove
  continuation the driver waits for a new parent model request, requests
  Pi's write tool, and reads back the resulting file before cleanup.
- `test/subagents/support/freeze.ts` intentionally blocks a test child's event loop.
  Don't install it. A separate test withholds a model response for three
  minutes while heartbeats continue.
- `test/subagents/panel.mjs` sends real terminal keystrokes to the parent and checks
  navigation, editor input, steering, resumption and live-to-saved transitions.
- `test/subagents/integration.mjs` exercises the lower-level launch helper.
  `test/subagents/supervision.mjs` checks state handling with simulated time.
