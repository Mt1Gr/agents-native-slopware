# Pi Roam

Opinionated additions to stock Pi Roam. Pick what helps your workflow and leave the rest. Each addition should explain what it changes, why it helps, and how to undo it without resetting unrelated settings.

## Install the configuration skill

From the repository root, with Git and a running systemd user manager:

```sh
./pi-roam/install.sh --daily-fetch
```

This clones GitHub's `main` into `~/.local/share/agents-native-slopware` separately from your development checkout and links only `pi-roam-config` into `~/.config/pi/skills/`. Enable Home folder skills in Roam. No recipes are applied. Omit `--daily-fetch` to install without scheduling a timer.

The `pi-roam-slopware-fetch.timer` user timer fetches daily without merging. Review and apply fetched changes when ready:

```sh
cd ~/.local/share/agents-native-slopware
git diff HEAD origin/main -- pi-roam/
# After reviewing:
git merge --ff-only origin/main
```

To stop automatic fetching, run `systemctl --user disable --now pi-roam-slopware-fetch.timer`. To remove the skill, unlink `~/.config/pi/skills/pi-roam-config` after verifying it points to that checkout. This leaves the clone and disabled unit files in place.

## Start with the configuration skill

Ask Pi Roam, Amp, or another agent with this checkout:

> Read `pi-roam/skills/pi-roam-config/SKILL.md`. I want to change a shortcut just for me. Check for conflicts and explain how to do it without changing anyone else's bindings.

The skill is separate from the [Pi TUI bundle](../pi/README.md). The optional [Slopware updater](plugins/slopware-updater/README.md) shows a download arrow before Inbox when a fetched update is ready. It works without a chat or model call.

## Where additions belong

| Directory | Use it for |
| --- | --- |
| [config](config/) | [Ctrl+L to change models](config/change-model.md) and other native configuration recipes. |
| [skills](skills/pi-roam-config/SKILL.md) | Procedures specific to Pi Roam, regardless of which agent runs them. Keep harness-independent workflows in [shared skills](../skills/). |
| [prompts](prompts/) | Reusable prompts for Roam sessions. |
| [plugins](plugins/) | New behavior, UI changes, or new kinds of things that need code. |

Keep the repository focused on reusable changes, not copies of a running Pi. For example, share a shortcut recipe and its rationale rather than an entire keyboard profile.
