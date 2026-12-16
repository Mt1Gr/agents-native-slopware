# Pi Schedule

Send one future prompt to the same saved, interactive Pi session. Pi uses its current model, tools and credentials. The scheduler never opens a second agent or writes the transcript.

## Install Schedule alone

Use Linux with Pi 1.10+, Node 22.19+, Git, `flock` and a working `systemctl --user`. Add this object to `packages` in `~/.pi/agent/settings.json`:

```json
{
  "source": "git:github.com/Mt1Gr/agents-native-slopware",
  "extensions": ["pi/extensions/schedule/index.ts"],
  "skills": []
}
```

Already using the bundle? Keep it. No sibling extension, Intercom, tmux or additional model account is required. Loading Schedule installs no service. Start Pi and run `/schedules setup`. Review the paths and confirm. Repeat setup to repair the unit. Reload other open sessions with `/reload`.

Even with standalone Pi, `node` must be on Pi's `PATH` during setup. Setup saves the absolute Node executable path so systemd doesn't need to load your shell or version manager. If an older unit starts `pi` instead of `node`, run `systemctl --user disable --now pi-schedule` to prevent unintended model requests. After updating, run `/reload` and `/schedules setup` to replace and re-enable the unit.

If setup fails, check `systemctl --user status pi-schedule` and `journalctl --user -u pi-schedule`. Run setup in a normal login session with a user bus. Schedule never enables lingering. The user manager may stop at logout.

## Schedule a turn

Try “Continue reviewing the parser tomorrow at 09:00 Europe/Warsaw.” Verify the instruction, session, time, zone, timing rule and code dependency in Pi. If the model guessed wrong, edit the instruction, toggle the options or cancel and clarify. For a repeated local hour specify the offset, for example `2026-10-25 02:30+01:00` in Warsaw. Check `/schedules` for a saved job before repeating a request.

- **Ask when due** is the default. Choose Run now, Postpone 30 minutes or Cancel schedule. Escape leaves it pending. Postponement asks for fresh consent.
- **Run if idle** allows a continuation to start when the original session is available. At 09:00 means no earlier than 09:00. Reopening at 10:32 can start it then. **Exact minute** requires review from 09:01 onward.
- Pi waits if you have a draft, a queued message, a dialog or a running turn. Changes to the conversation (including `/compact` and context edits), conflicting tasks and missing references require review. Close duplicate sessions. Reopen the original transcript in its original directory, not a fork.
- Keep **Uses local changes** on for edits, tests and uncertain tasks. Two such scheduled turns cannot run together in one Git worktree. Outside Git, Schedule uses the folder. If the worktree root changes, cancel the affected schedule, run `/reload` and schedule it again. Turn this option off for independent tasks such as checking CI for a fixed remote commit. This does not lock files against other programs.

For “Ship these changes at 20:00”, commit first. Give the exact destination, check the displayed commit and confirm again when due. If HEAD changes, cancel and reschedule. Schedule recognizes common English shipping terms. **Never preapprove a prompt that could ship**. Cancel if the commit or destination is missing. Classification and instructions cannot restrict Pi's tools or detect every change to a remote. Check the actual remote before repeating a push.

## Manage schedules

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

Run `/reload`, then `/schedules setup` and check `/schedules`. Updates retain approvals, so overdue jobs can run on reconnect. Cancel unwanted jobs before stopping. Repeat setup after moving Node or the package.

To remove, run `/schedules uninstall` **before** removing the package or disabling Schedule. Confirm the pending jobs. The service revokes pending approvals and removes its unit. Reinstalling keeps those jobs for review.

If you already removed the package, check that the unit starts with `# Managed by Pi Schedule`. Disable it and move the closed state aside **before** reinstalling. Manual removal does not revoke approvals in the backup. Never restore it into a running scheduler.

```sh
unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/pi-schedule.service"
head -n1 "$unit" | grep -Fx '# Managed by Pi Schedule' &&
  systemctl --user disable --now pi-schedule &&
  mv "${XDG_STATE_HOME:-$HOME/.local/state}/pi-schedule" "$HOME/pi-schedule-disabled-$(date +%s)" &&
  rm "$unit" && systemctl --user daemon-reload
```

The systemd user service stores prompts and job history in SQLite under `$XDG_STATE_HOME/pi-schedule` (default `~/.local/state/pi-schedule`). The socket lives at `$XDG_RUNTIME_DIR/pi-schedule/scheduler.sock`. Keep these paths consistent between Pi and systemd. Trust only programs you trust with your account: same-user processes can access the socket and state. Keep secrets out of prompts.
