# Agents Native Slopware

## pi-tasks

One general-purpose Pi task per detached tmux session. No agent profiles or
additional npm dependencies. Tested locally with Pi 1.10.0, tmux 3.8 and Node 26.

Install for your Pi user (requires GitHub access to this private repository, and `pi` and `tmux` on PATH):

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

Start Pi or run `/reload` in an open session. To uninstall, use
`pi remove git:github.com/Mt1Gr/agents-native-slopware`.

Alternatively, try from a checkout without installing globally:

```sh
pi -e "$PWD/index.ts"
```

Ask Pi: “Delegate two independent tasks in parallel: identify the test command
and summarize the public API. Don't edit files. Compare their findings.”

- `task({prompt, name?, model?, thinking?, cwd?, context?: "fresh" | "fork", resume?: runId})`
  starts immediately and returns a run ID. Defaults to fresh context, parent
  provider/model, thinking level and cwd. Use an exact `provider/model` for
  overrides. Resume creates a new run using the prior session file and options;
  fork uses Pi's native --fork on the saved parent session at child startup.
- `task_status({action?: "list" | "wait-any" | "wait-all" | "stop", ids?: string[]})`
  inspects this parent's tasks. Waits end on attention or after 60s without
  cancelling work. Stop requires one active run ID. Four live tasks per parent;
  no queue. Normally just yield: the extension wakes the idle parent itself.
- Inspect a running child: `tmux -L pi-tasks attach -t task-<run-id>`.
  Detach with Ctrl-b d. If pi-intercom is loaded in both sessions, use the
  live childId from status for messaging; task names aren't routing addresses.

## Inspect and steer children from the keyboard

The task strip appears below the editor after the first launch. It shows
active tasks and their current tool or state, then collapses to a recent-task
count. Each row shows the name, status and model. The nearly full-screen
inspector leaves the parent running and does not attach or resize the child.

| Where | Keys | Action |
| --- | --- | --- |
| Empty prompt | ↓ | Select the first task. ↑ still recalls prompt history. |
| Task list | ↑ / ↓ | Move between tasks. ↑ above the first row returns to the editor. |
| Task list | Enter | Open the selected session. |
| Live inspector | Type, Enter | Steer this child at the next turn boundary. |
| Saved inspector | Type, Enter | Resume the saved session with a follow-up. |
| Inspector | ← / → | Switch sessions when the input is empty, otherwise edit your message. |
| Inspector | ↑ / ↓, PgUp / PgDn | Scroll the preview. With no draft, Home / End jump to the beginning / tail. |
| Message draft | Esc | Clear the draft without sending. |
| Inspector or list | Esc | Back one level. Typing in the list also returns to the prompt. |

Live steering uses Pi’s native steering queue through the task bridge, not
shell keystrokes. “Steering queued” means the child bridge accepted the
message, not that a running tool was interrupted. If the task finishes
during typing, confirm with Enter again to resume. A follow-up launches a
new run against the same saved session, including any later turns. It is
not a fork. A second active writer to the same session is rejected.

Use `/tasks` to open the inspector directly, including with another editor.
The arrow shortcut requires Pi's CustomEditor or a subclass and stays out of
drafts, completion menus and other overlays. Use Ctrl+O to expand compact
tool results with Pi's default keybindings.

Live and saved views show the conversation, short tool calls and failure
markers without the child editor, footer or raw tool output. The header
shows the child's estimated context usage and window, e.g. `12.0%/128k`.
`?` means Pi can't estimate usage yet. Older runs may have no reading.
Streaming text updates with the child heartbeat. The preview reads the
last 512 KiB of session records. The full session remains on disk.

![Selecting a task below the Pi editor](docs/select.png)

[Live inspector screenshot](docs/inspect.png). Both images are rendered
from actual tmux captures using a scripted local model.

## Recovery

Child status and immutable terminal results live under
`<Pi agent dir>/tasks/<parent-session-id>/<run-id>/`. The parent checks every
two seconds while idle. A vanished tmux session becomes interrupted after a
startup grace period. A missing heartbeat (30s) or no progress (3 min) raises
an attention notice once per reason per run, without killing the child.
A notice is acknowledged only after a later non-error assistant message
on the parent branch. Explicit aborts count as handled to respect user
cancellation. If the parent's model fails to answer, the extension retries
the notice once per loaded runtime, not the child assignment. After a second
failure, check task_status or /reload to re-arm delivery. Reopen the same
parent with this extension loaded to recover work completed while away.

## Limits

Interactive persistent parents only. Use one process per parent session.
No sandbox: children share files, permissions and installed Pi extensions.
Don't assign concurrent edits to overlapping files. Stop closes tmux, not
necessarily every descendant spawned by a command. Reloading a *child*
interrupts its assignment. Notifications may repeat. A later assistant
message does not prove that the model acted correctly.
Status previews keep the last 6,000 characters; full output and prompts
remain on disk. No automatic cleanup. No custom reviewer or Mitsupi adapter.

## Tests

Run `node --test test/*.mjs` for standard tests. For the full suite including
wall-clock deadlines and a local pi-intercom installation, from this repo:

```sh
out=$(mktemp -d)
PI_TASK_EVIDENCE="$out" PI_TASK_LONG=1 \
  PI_TASK_INTERCOM="$HOME/.pi/agent/npm/node_modules/pi-intercom/index.ts" \
  node --test --test-reporter=spec test/*.mjs
echo "Turn traces: $out"
```

The full run takes about three minutes. The test driver uses a scripted
localhost model endpoint, not a paid model or a human operator. Pi's
interactive runtimes, tools, session files, tmux processes and timers are
real. Each scenario uses private tmux sockets and temporary Pi storage.
The optional intercom test uses a separate broker directory and routing scope.

- `test/behavior.mjs` and `test/timers.mjs` go through the public tool
  interface. Neither imports the extension or writes task state. To prove
  continuation the driver waits for a new parent model request, requests
  Pi's write tool, and reads back the resulting file before cleanup.
- `test/support/freeze.ts` intentionally blocks a test child's event loop.
  Don't install it. A separate test withholds a model response for three
  minutes while heartbeats continue.
- `test/panel.mjs` sends real terminal keystrokes to the parent and checks
  navigation, editor input, steering, resumption and live-to-saved transitions.
- `test/integration.mjs` exercises the lower-level launch helper.
  `test/supervision.mjs` checks state handling with simulated time.
