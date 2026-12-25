# Pi Roam

Opinionated additions to stock Pi Roam. Pick what helps your workflow and leave the rest. Each addition should explain what it changes, why it helps, and how to undo it without resetting unrelated settings.

## Install the Roam bundle

Use the [Pi Roam command](../README.md#pi-roam) with the default Pi Roam 1.11+ server running. It installs the skills, [Skill Picker](plugins/skill-picker/README.md) and the [sidebar updater](plugins/slopware-updater/README.md). Type `$` in the composer to see only skills. Enable **Home folder skills** in Roam if disabled. The installer adds the [Amp-style shortcuts and Ctrl+L model picker](config/README.md#shortcut-defaults) for everyone on that Pi. Other recipes and daily fetching stay off.

If you installed before Skill Picker, rerun the Roam command once. Both bundle commands fast-forward a clean installed `main` checkout, register the picker from it and upgrade an unmodified copy of the old updater. Review pending changes in **Plugins** and choose **Apply** once to load the upgraded updater. Apply includes unrelated pending edits. The old sidebar button alone cannot upgrade its separate copy.

For later updates, use the sidebar button to reload Skill Picker without applying unrelated edits. If you rerun a bundle command instead, Roam leaves changes to an already registered picker pending. Review the edits in **Plugins** before choosing **Apply**.

To opt out of `$` completion, disable **Skill Picker** in Plugins. Reinstalling the bundle or confirming a sidebar update preserves that choice. Removing the source instead allows the next bundle install or confirmed update to add it again.

The [Everything command](../README.md#everything) also installs Pi TUI and links its shared skills into `~/.agents/skills/`. Those links follow `pi update`. Remove them before removing the Pi TUI package.

To remove the updater, run `pi-roam plugin remove ~/.local/share/mtgr.slopware-updater`. This leaves the copied folder and the skills in place.

## Development

Follow the [repository mise setup](../README.md#development). For Roam alone, use `mise run setup:roam` instead of `mise run setup`. Skip `install.sh` when developing: it installs skills from GitHub's `main`, not your working tree.

From the repository root, run `mise run check:roam` for TypeScript, Biome lint and plugin validation, then `mise run test:roam` for offline tests. Neither needs a running Pi. The SDK, CLI and page testing libraries live in `pi-roam/node_modules`, outside the Pi TUI workspace. Find the version-matched guides in `pi-roam/node_modules/@earendil-works/pi-roam/docs/`, starting with `pi-roam.md`, `writing-plugins.md` and `testing.md`.

`pi-roam plugin check` checks each plugin as a standalone package. Its warnings about a missing SDK dev dependency and `tsconfig.json` refer to the plugin directory. We share both at the `pi-roam/` level so they stay out of the files users copy into Pi.

## Install the shared and Roam skills

To install just the skills or add daily fetching to an existing install, run the following from the repository root. You need Git, Node.js 22.19+, npm, and a running systemd user manager for the optional timer:

```sh
./pi-roam/install.sh --daily-fetch
```

This clones GitHub's `main` into `~/.local/share/agents-native-slopware` separately from your development checkout, installs locked browser dependencies without lifecycle scripts, and links `pi-roam-config` and the [shared skills](../skills/) into `~/.config/pi/skills/`. Enable Home folder skills in Roam. Existing unrelated skills stay untouched. A conflicting name stops installation. No recipes are applied. Omit `--daily-fetch` to install without scheduling a timer.

The `pi-roam-slopware-fetch.timer` user timer fetches daily without merging. Review and apply fetched changes when ready:

```sh
cd ~/.local/share/agents-native-slopware
git diff HEAD origin/main -- pi-roam/ skills/ package-lock.json
# After reviewing:
git merge --ff-only origin/main
```

Existing links follow the updated files. Rerun the installer after merging new skill directories or browser dependency changes.

To stop automatic fetching, run `systemctl --user disable --now pi-roam-slopware-fetch.timer`. To uninstall, remove only symlinks in `~/.config/pi/skills/` pointing into that checkout. This leaves the clone and disabled unit files in place.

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
| [plugins](plugins/) | [Skill Picker](plugins/skill-picker/README.md) (`$` completion) and the [sidebar updater](plugins/slopware-updater/README.md). |

Keep the repository focused on reusable changes, not copies of a running Pi. For example, share a shortcut recipe and its rationale rather than an entire keyboard profile.
