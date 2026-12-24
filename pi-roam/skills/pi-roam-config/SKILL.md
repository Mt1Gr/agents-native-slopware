---
name: pi-roam-config
description: Help users customize stock Pi Roam shortcuts, appearance, and plugin choices. Use for explaining settings, checking conflicts, applying selected tweaks, or writing reusable configuration recipes. Not for Pi TUI.
---

Resolve scripts and references relative to this skill.

1. Identify the desired behavior and who should see it. Prefer a personal setting for a personal request. Do not turn a preference into a Pi-wide default without approval.
2. If the target is unclear, run `scripts/inspect.sh` for the default Pi or pass `--pi NAME` or `--dir PATH`. This reports the version and paths, not active preferences. Do not start a stopped server just to inspect it.
3. Check [native configuration](references/configuration.md) and [personal controls](references/preferences.md) for existing behavior, overrides, and conflicts. Prefer built-in controls before suggesting a plugin.
4. Explain the smallest change and how to undo it. For advice or comparison, stop here. If asked to apply it, preserve unrelated settings and respect policy locks. Validate file changes with `pi-roam config check` on the selected Pi and verify the actual behavior separately.
5. When asked to share a tweak, follow the repository's [recipe guidelines](../../config/README.md). Write a focused example, not an export of the user's setup.
