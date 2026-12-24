# Pi Roam

Opinionated additions to stock Pi Roam. Pick what helps your workflow and leave the rest. Each addition should explain what it changes, why it helps, and how to undo it without resetting unrelated settings.

## Start with the configuration skill

Ask Pi Roam, Amp, or another agent with this checkout:

> Read `pi-roam/skills/pi-roam-config/SKILL.md`. I want to change a shortcut just for me. Check for conflicts and explain how to do it without changing anyone else's bindings.

The skill is available from this checkout, separate from the [Pi TUI bundle](../pi/README.md). There is no installable Roam plugin bundle yet.

## Where additions belong

| Directory | Use it for |
| --- | --- |
| [config](config/) | [Ctrl+L to change models](config/change-model.md) and other native configuration recipes. |
| [skills](skills/pi-roam-config/SKILL.md) | Procedures specific to Pi Roam, regardless of which agent runs them. Keep harness-independent workflows in [shared skills](../skills/). |
| [prompts](prompts/) | Reusable prompts for Roam sessions. |
| [plugins](plugins/) | New behavior, UI changes, or new kinds of things that need code. |

Keep the repository focused on reusable changes, not copies of a running Pi. For example, share a shortcut recipe and its rationale rather than an entire keyboard profile.
