# Pi Background

Background runs independent Pi Durable agents even after you close Pi.

## Install Background

Use Linux with Pi 1.10+, Node 22.19+, Git, `flock` and a working `systemctl --user`. Add this object to `packages` in `~/.pi/agent/settings.json`:

```json
{
  "source": "git:github.com/Mt1Gr/agents-native-slopware",
  "extensions": ["pi/extensions/background/index.ts"],
  "skills": []
}
```

Already using the bundle? Keep it. Loading Background installs no service. Run `/background setup` and review the paths before confirming. Reload other open sessions with `/reload`.

Even with standalone Pi, `node` must be on Pi's `PATH` during setup. Setup saves the absolute Node executable path so systemd doesn't need to load your shell or version manager. If an older unit starts `pi` instead of `node`, run `systemctl --user disable --now pi-schedule` to prevent unintended model requests. After updating, run `/reload` and `/background setup` to replace and re-enable the unit.

If setup fails, check `systemctl --user status pi-schedule` and `journalctl --user -u pi-schedule`. Run setup in a normal login session with a user bus. Background never enables lingering. The user manager may stop at logout.

## Delegate independent work

In normal Pi, try “Start a background agent to audit the parser. Exclude generated files. Report unreachable branches with file names. No edits.” Check the handoff before approving. The agent gets its own conversation, not your chat. Include the context it needs.

Choose a built-in OpenAI or OpenAI Codex model signed in through Pi with ChatGPT. The service uses the original Pi profile's OAuth credentials and refuses API-key fallback. This does not guarantee billing or available quota. Changing supervisors keeps that profile. Use **Model** or discuss a change with Pi and confirm it. New requests use the approved model; requests already underway can finish first. Switching providers sends conversation history to the new provider.

Read-only agents can read and search the live project, including untracked files. For edits, approve a separate Git worktree at the displayed commit. Uncommitted edits aren't copied. Review each command carefully: **shell commands run as your user, outside a sandbox**, and can access other files or the network. The service doesn't merge or ship results for you.

Open `/background` to see project agents and those supervised here. Tab switches to global search, then archived agents. Enter opens the question, activity or result. Tab shows history. Enter again opens actions. In another Pi session, find the agent and choose **Supervise here**. The previous session loses automatic delivery.

An idle supervisor can answer a routine question with one separate request to its current model. The model gets the approved goal and that question, without your chat or foreground tools. It can only send a text answer to that question. Results and command requests appear as notifications. Command approvals require you. If the supervisor leaves the question open, use **Give feedback** to discuss it with Pi. Review the final instruction before sending it.

The service runs two agents at once. Each assignment defaults to 50 tool rounds and 60 active minutes. Waiting for a reply releases a slot and pauses the clock. An answered agent keeps its queue position.

If an agent is **paused** because Pi couldn't verify your subscription, sign in again in the original profile. Choose **Retry** in `/background` to resume with your saved answer, or **Stop** to abandon it.

A powered-off machine cannot run agents. Check `/background` for interrupted work and inspect the worktree and external effects before approving more work. Archive hides an idle agent. Clean up removes its worktree separately, after you preserve files and commits.

## Update or remove

Upgrading from Schedule? Stop the old service before updating. Remove `pi/extensions/schedule/index.ts` from any explicit extension list. Background keeps the existing `pi-schedule` service and storage paths. It ignores saved reminders and marks pending delayed starts as stopped. If you only used Schedule, follow the manual removal steps below instead of enabling Background.

Finish active turns first. To update, stop the service, back up the closed state directory to a new private location and update the Git package:

```sh
systemctl --user stop pi-schedule &&
  cp -a "${XDG_STATE_HOME:-$HOME/.local/state}/pi-schedule" "$HOME/pi-schedule-backup-$(date +%s)" &&
  pi update git:github.com/Mt1Gr/agents-native-slopware
```

Run `/reload`, then `/background setup`. Repeat setup after moving Node or the package.

Before removing the package, finish or stop accepted work and run `/background uninstall`. Closing Pi or unloading the extension leaves the service running.

For manual removal, check that the unit starts with `# Managed by Pi Schedule`. Disable it and move the closed state aside **before** reinstalling. Manual removal does not revoke approvals in the backup. Never restore it into a running service.

```sh
unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/pi-schedule.service"
head -n1 "$unit" | grep -Fx '# Managed by Pi Schedule' &&
  systemctl --user disable --now pi-schedule &&
  mv "${XDG_STATE_HOME:-$HOME/.local/state}/pi-schedule" "$HOME/pi-schedule-disabled-$(date +%s)" &&
  rm "$unit" && systemctl --user daemon-reload
```

The systemd user service stores prompts and job history in SQLite under `$XDG_STATE_HOME/pi-schedule` (default `~/.local/state/pi-schedule`). The socket lives at `$XDG_RUNTIME_DIR/pi-schedule/scheduler.sock`. Keep these paths consistent between Pi and systemd. Trust only programs you trust with your account: same-user processes can access the socket and state. Keep secrets out of prompts.
