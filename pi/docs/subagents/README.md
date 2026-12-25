# Subagents

Each subagent runs in a detached tmux session. No agent profiles or
additional npm dependencies. Tested locally with Pi 1.10.0, tmux 3.8 and Node 26.

Ask Pi: “Delegate two independent tasks in parallel: identify the test command
and summarize the public API. Don't edit files. Compare their findings.”

- `task({prompt, name?, model?, thinking?, cwd?, context?: "fresh" | "fork", resume?: runId})`
  starts immediately and returns a run ID. Defaults to fresh context, parent
  provider/model, thinking level and cwd. Use an exact `provider/model` for
  overrides. Resume creates a new run using the prior session file and options;
  fork uses Pi's native --fork on the saved parent session at child startup.
- `task_status({action?: "list" | "wait-any" | "wait-all" | "stop" | "reply", ids?: string[], requestId?, answer?})`
  inspects this parent's tasks. Waits end on attention or after 60s without
  cancelling work. Stop requires one active run ID. Eight live tasks per parent;
  no queue. Normally just yield: the extension wakes the idle parent itself.
- Inspect a running child: `tmux -L pi-tasks attach -t task-<run-id>`.
  Detach with Ctrl-b d. If pi-intercom is loaded in both sessions, use the
  live childId from status for steering; task names aren't routing addresses.
  Detached children exit when they finish, so they reject Intercom follow-ups.

When a child needs permission, sign-in or input, `/tasks` shows the reason and
both waits return early. `task_status` reports `state: "blocked"`, the blocker
kind and an `attach` command. Answer in the child. The parent receives no
dialog text or answers. A new dialog can notify you again, even for the same task.

`contact_supervisor` works without Intercom. A child can report progress or
ask its parent a question. A question ends a wait on that child and stays in
`contact` for up to ten minutes. For a text decision, you can also answer
directly in `/tasks` when the input says **Answer**. The first answer wins.
The parent can reply with
`task_status({action: "reply", requestId: contact.id, answer: "Skip fixtures"})`.
For interviews, use `answer: {responses: [{id, value}]}` with one answer per
non-info question and an array for multi-select. A recorded reply doesn't
prove the child read it. Progress updates don't block; only the latest is
kept and the final result replaces it.

## Terminal status in Herdr Core and Rex

With [terminal status enabled](../../README.md#terminal-status-and-notifications),
each task has a record named `pi-tasks/<run-id-without-hyphens>`. In Herdr Core,
check `records` in `hc get <terminal>` even when the parent's `status` says `done`.
In Rex, run `rex block call -b "$REX_BLOCK" program_status`.

Tasks report `working` until a Pi dialog needs input (`blocked`) or the run
finishes (`done` or `error`). Attach to the child to answer a dialog. A slow
task can report a heartbeat or progress warning without claiming it needs input.
Records include the task name, never prompts, dialog text or replies. Stopping a
task, acknowledging its result in the parent, or leaving the session clears its record.

## Inspect and steer children from the keyboard

The task summary shows the active count and any warnings, or the recent
count when all tasks finish. It appears above the editor, or in its bottom
border with UI Prompt. Press ↓ at an empty prompt to list tasks below it.
The list shows your position and navigation keys. Esc returns to the prompt.

Finished sessions move to **Earlier in this session** after 30 seconds,
on the next refresh. The summary clears when only history remains. Press ↓ at an
empty prompt to browse history. Expiry pauses while you browse or inspect.

Each session appears once, with its latest run. `task_status` still lists all
runs. While browsing recent or older sessions, live tasks stay pinned above the
scrolling rows, leaving at least one row for the selection. For example, with
four live tasks and four rows, three stay pinned and the fourth scrolls.

The inspector opens in a centered popup over the parent session. The top border
shows the task name, its position in the list and its status. Small terminals
use a compact, borderless view. The parent keeps running, and opening the
preview does not attach to or resize the child.

| Where | Default keys | Action |
| --- | --- | --- |
| Empty prompt | ↓ | Select the first task or the history row. ↑ still recalls prompt history. |
| Task list | ↑ / ↓ | Move between tasks. ↑ above the first row returns to the editor. |
| Earlier in this session | Enter / Esc | Expand and select the first older session / collapse history. |
| Task list | Enter | Open the selected session. |
| Live inspector | Type, Enter | Steer this child at the next turn boundary. |
| Live inspector, empty input | Ctrl+C, then Enter within 3 seconds | Stop only the displayed run. Esc cancels confirmation. |
| Saved inspector | Type, Enter | Resume the saved session with a follow-up. |
| Inspector | ← / → | Switch sessions when the input is empty, otherwise edit your message. |
| Inspector | ↑ / ↓, PgUp / PgDn | Scroll the preview. With no draft, Home / End jump to the beginning / tail. |
| Message draft | Esc | Clear the draft without sending. |
| Inspector or list | Esc | Back one level. Typing in the list also returns to the prompt. |

The list and inspector follow Pi’s selection, submit and cancel bindings.
The empty-prompt shortcut follows `tui.editor.cursorDown` (default ↓).
The ← / → shortcuts to switch tasks and Ctrl+C to request a stop stay fixed.
With a draft, Ctrl+C clears it by default. The inspector uses Pi’s first
confirm key other than Ctrl+C (fallback Enter). If Ctrl+C is your only cancel
key, Esc still backs out of the inspector. Switching tasks cancels a pending stop.

Stopping ends the child's tmux session and leaves the inspector open.
It does not undo changes to files. If the child stopped before Pi saved its
session, the inspector shows a read-only preview instead of offering Resume.

Live steering uses Pi’s native steering queue through the task bridge, not
shell keystrokes. “Steering queued” means the child bridge accepted the
message, not that a running tool was interrupted. If the task finishes
during typing, confirm with Enter again to resume. If the parent resumes the
session while you type, confirm again before sending to the new run.
A follow-up launches a new run against the same saved session, including
any later turns. It is not a fork. A second active writer to the same
session is rejected.

Use `/tasks` to open the inspector directly, including with another editor.
The arrow shortcut requires Pi's CustomEditor or a subclass and stays out of
drafts, completion menus and other overlays. Use Ctrl+O to expand compact
tool results with Pi's default keybindings.

Live and saved views show the conversation, short tool calls and failure
markers without raw tool output. The popup footer shows the child's model
and estimated context usage, e.g. `12.0%/128k`.
`?` means Pi can't estimate usage yet. Older runs may have no reading.
Streaming text updates with the child heartbeat. The preview reads the
last 512 KiB of session records. The full session remains on disk.

![Selecting a task below the Pi editor](select.png)

[Live inspector screenshot](inspect.png). Both images are rendered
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
remain on disk. No automatic cleanup.

## Uninstall

Run `pi remove git:github.com/Mt1Gr/agents-native-slopware` and `/reload` in Pi.
