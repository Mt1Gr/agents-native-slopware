# Pi Schedule and Background

Schedule sends a future prompt to the same saved Pi session. Background runs independent Pi Durable agents even after you close Pi. Enable both to start an independent agent later. They share one Linux user service.

## Install either extension or both

Use Linux with Pi 1.10+, Node 22.19+, Git, `flock` and a working `systemctl --user`. Add this object to `packages` in `~/.pi/agent/settings.json`:

```json
{
  "source": "git:github.com/Mt1Gr/agents-native-slopware",
  "extensions": ["pi/extensions/schedule/index.ts", "pi/extensions/background/index.ts"],
  "skills": []
}
```

Already using the bundle? Keep it. Otherwise remove either path above if you only want one extension. Loading an extension installs no service. Run `/schedules setup` for reminders or `/background setup` for immediate agents. For delayed agents, load both and choose **Enable both** from either command. Review the paths before confirming. Reload other open sessions with `/reload`.

Even with standalone Pi, `node` must be on Pi's `PATH` during setup. Setup saves the absolute Node executable path so systemd doesn't need to load your shell or version manager. If an older unit starts `pi` instead of `node`, run `systemctl --user disable --now pi-schedule` to prevent unintended model requests. After updating, run `/reload` and `/schedules setup` to replace and re-enable the unit.

If setup fails, check `systemctl --user status pi-schedule` and `journalctl --user -u pi-schedule`. Run setup in a normal login session with a user bus. Schedule never enables lingering. The user manager may stop at logout.

## Delegate independent work

In normal Pi, try “Tomorrow at 09:00, start a background agent to audit the parser. Exclude generated files. Report unreachable branches with file names. No edits.” For immediate work, say “Start a background agent now.” Check the handoff before approving. The agent gets its own conversation, not your chat. Include the context it needs.

Choose a built-in OpenAI or OpenAI Codex model signed in through Pi with ChatGPT. The service uses the original Pi profile's OAuth credentials and refuses API-key fallback. This does not guarantee billing or available quota. Changing supervisors keeps that profile. Use **Model** or discuss a change with Pi and confirm it. New requests use the approved model; requests already underway can finish first. Switching providers sends conversation history to the new provider.

Read-only agents can read and search the live project, including untracked files. For edits, approve a separate Git worktree at the displayed commit. Uncommitted edits aren't copied. Review each command carefully: **shell commands run as your user, outside a sandbox**, and can access other files or the network. The service doesn't merge or ship results for you.

Open `/background` to see project agents and those supervised here. Tab switches to global search, then archived agents. Enter opens the question, activity or result. Tab shows history. Enter again opens actions. In another Pi session, find the agent and choose **Supervise here**. The previous session loses automatic delivery.

An idle supervisor can answer a routine question with one separate request to its current model. The model gets the approved goal and that question, without your chat or foreground tools. It can only send a text answer to that question. Results and command requests appear as notifications. Command approvals require you. If the supervisor leaves the question open, use **Give feedback** to discuss it with Pi. Review the final instruction before sending it.

The service runs two agents at once. Each assignment defaults to 50 tool rounds and 60 active minutes. Waiting for a reply releases a slot and pauses the clock. An answered agent keeps its queue position. Flexible starts can queue. An exact start must claim a slot during the approved minute without jumping older ready work. A missed minute requires review.

Open `/schedules` to edit or cancel a pending start. **Dispatched** in history means Background accepted the assignment, even if it is still queued. Open that entry or use `/background` for progress and results. After dispatch, **Stop** withdraws work but doesn't undo changes.

If an agent is **paused** because Pi couldn't verify your subscription, sign in again in the original profile. Choose **Retry** in `/background` to resume with your saved answer, or **Stop** to abandon it. If you removed Schedule, you can still cancel a **held** start in `/background`. To reschedule it instead, enable Schedule again and review the start.

A powered-off machine cannot run agents. After restart, the service checks saved dispatch receipts before retrying. Check `/background` for interrupted work and inspect the worktree and external effects before approving more work. Archive hides an idle agent. Clean up removes its worktree separately, after you preserve files and commits.

## Schedule a turn

Try “Continue reviewing the parser tomorrow at 09:00 Europe/Warsaw.” **Your request approves the turn.** Pi saves it without a setup dialog and shows the task, time, zone and schedule ID. The agent interprets your request and can use its usual tools when the turn runs. For a repeated local hour specify the offset, for example `2026-10-25 02:30+01:00` in Warsaw.

- **Run if idle** is the default. At 09:00 means no earlier than 09:00. Reopening the original session at 10:32 can start it then. If you require that exact minute, Pi asks for review from 09:01 onward.
- Say “ask me before running” for **Ask when due**. Choose Run now, Postpone 30 minutes or Cancel schedule. Escape leaves it pending.
- Pi waits if you have a draft, a queued message, a dialog or a running turn. Changes to the conversation (including `/compact` and context edits), conflicting tasks and missing references require review. Close duplicate sessions. Reopen the original transcript in its original directory, not a fork.
- Pi treats edits, tests and uncertain tasks as dependent on local changes. Two such turns cannot run together in one Git worktree. Outside Git, Schedule uses the folder. If the worktree root changes, cancel the affected schedule, run `/reload` and schedule it again. This does not lock files against other programs.

For a recurring check, try “Check CI for PR #42 every 30 minutes until it passes.” Pi starts after one interval unless you give a first time. Intervals are fixed durations from 15 minutes to 365 days, so a 24-hour interval can shift local time at daylight saving changes. After a successful turn, Schedule skips missed intervals and arms the next one. The agent decides when the stopping condition is met and stops the series. An interrupted turn requires review. Shipping and independent background starts are one-off only.

For “Ship these changes at 20:00”, commit first. Give the exact destination, check the displayed commit and confirm again when due. If HEAD changes, cancel and reschedule. Pi classifies the task and Schedule also checks common English shipping terms. **Cancel a shipping task if you see Run if idle** or the commit or destination is missing. Classification and instructions cannot restrict Pi's tools or detect every change to a remote. Check the actual remote before repeating a push.

## Manage schedules

Ask “What’s scheduled here?”, “Move the CI check to Friday at 10:00” or “Cancel the CI check.” These actions cover pending turns in this session only. Moving keeps the interval and delivery mode. Cancelling stops the whole series. Extension notifications cannot create, move or cancel schedules.

**Use `/schedules` to inspect jobs without changing the conversation.** Asking in chat changes the conversation, so existing automatic turns need review when due. Choosing Run now approves the held occurrence. Once it finishes successfully, an automatic series resumes its usual delivery mode.

Open `/schedules` and type to filter by task, folder, session or status. The list shows local times, with the current session first. Use ↑/↓ to preview a prompt, Enter to see its original time zone and details, Tab to switch between pending jobs and history, and Esc to go back. Page Up and Page Down scroll long prompts. Back keeps your filter and selection.

Due prompts default to Back. Choose Run now deliberately. Cancel a pending job from any session by choosing Cancel schedule and confirming. Run, postpone or dismiss a warning only in the original session. After dispatch, interrupt in Pi instead.

**Turn finished** means Pi ended normally, not that an external action succeeded. Schedule marks a task **Needs review** if Pi doesn't report the matching prompt within 10 seconds, or if the turn doesn't finish within an hour of starting. A disconnect or abort can also require review. These timeouts don't stop Pi. Inspect the original session and any external effects before dismissing. Schedule does not replay uncertain attempts.

## Update or remove

Finish active turns first. To update, stop the service, back up the closed state directory to a new private location and update the Git package:

```sh
systemctl --user stop pi-schedule &&
  cp -a "${XDG_STATE_HOME:-$HOME/.local/state}/pi-schedule" "$HOME/pi-schedule-backup-$(date +%s)" &&
  pi update git:github.com/Mt1Gr/agents-native-slopware
```

Run `/reload`, then setup for your enabled extensions. Setup backs up closed state when upgrading the old Schedule unit. Reminder approvals survive, so overdue reminders can run on reconnect. Cancel unwanted jobs before stopping. Pending background timers from the development version need review when both extensions are enabled. Repeat setup after moving Node or the package.

Before removing the package, run `/schedules uninstall` and `/background uninstall` for the features you enabled. Removing either holds pending agent starts for review. Removing Schedule leaves accepted agents running. Finish or stop accepted work before removing Background. Reminders keep working if Schedule stays enabled. Only removing the last feature removes the unit. Closing Pi or unloading an extension leaves the service running.

If you already removed the package, check that the unit starts with `# Managed by Pi Schedule`. Disable it and move the closed state aside **before** reinstalling. Manual removal does not revoke approvals in the backup. Never restore it into a running scheduler.

```sh
unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/pi-schedule.service"
head -n1 "$unit" | grep -Fx '# Managed by Pi Schedule' &&
  systemctl --user disable --now pi-schedule &&
  mv "${XDG_STATE_HOME:-$HOME/.local/state}/pi-schedule" "$HOME/pi-schedule-disabled-$(date +%s)" &&
  rm "$unit" && systemctl --user daemon-reload
```

The systemd user service stores prompts and job history in SQLite under `$XDG_STATE_HOME/pi-schedule` (default `~/.local/state/pi-schedule`). The socket lives at `$XDG_RUNTIME_DIR/pi-schedule/scheduler.sock`. Keep these paths consistent between Pi and systemd. Trust only programs you trust with your account: same-user processes can access the socket and state. Keep secrets out of prompts.
