# Contributing to Pi Roam

## This is not a Pi Roam fork

This repository collects optional additions that work with Pi Roam. Keep each one usable on its own, without requiring changes to Pi Roam itself.

## Native Pi Roam first

Check the closest built-in feature and matching docs. Try settings first, then public plugin APIs. Explain any workaround before building it.

## Web plugin UI

- Integrate through public `@earendil-works/pi-roam/v1` APIs and their web subpaths. Use `@earendil-works/elanor-react` for controls, as in [Skill Picker](plugins/skill-picker/web.tsx).
- Inherit Roam’s theme and leave global styles to Roam. Scope plugin styles to a [CSS module](plugins/skill-picker/picker.module.css) and use semantic variables such as `var(--semantic-color-background-surface)`.
- Keep menu and picker choices neutral. Elanor’s tertiary buttons default to blue even with `semantic="neutral"`, so use `var(--semantic-color-text-primary)` for ordinary choices. Show selection with a checkmark and preserve the focus ring.
- Use `<ActionRow plain>` for ordinary settings actions. Roam defaults to link-colored text, which should distinguish navigation links.

## Where to put your contribution

Choose the simplest way to share what you found. For example, if a built-in setting solves the problem, document it in `config/` instead of writing a plugin.

| If you need… | Use |
| --- | --- |
| An existing setting | `config/` recipe with scope, verification and undo steps |
| A reusable request | `prompts/` |
| A procedure that needs judgment | Choose by what the skill manages, not which agent runs it. Use a dedicated Pi TUI or Pi Roam skill for procedures specific to that interface. <br>Put general procedures in a global skill under `skills/<name>/SKILL.md` at the repository root. |
| New behavior | `plugins/<name>/` |

## Before submitting

- When verifying a plugin, including as a verification subagent, identify each user entry point it replaces. Exercise each changed web flow in Roam's Chromium harness from the first user action through the persisted result. Pair a configured fixture with a fresh one missing a prerequisite. Verify refusal, explicit recovery and what stays untouched. Report the fixtures, actions, observed state and any untested paths. Loading a plugin or calling its worker directly doesn't cover its UI.
- For Roam upgrades, follow [Before a Roam upgrade](README.md#before-a-roam-upgrade). Require the Chromium scenarios and review permission differences before shipping. Never restore a restriction by changing a user's settings automatically.
- Ship every plugin and shortcut ready to use after either copy-paste install (`roam` or `all`) or a sidebar update. Register plugins in `bundle.json` (except the updater, installed by `prepare.sh`) and shortcuts in `config/keybindings.json`. Verify all three paths without manual setup and respect existing overrides.
- Work in the checkout. Never commit credentials or live data. Don’t change a running Pi or shared defaults without permission.
- Update `README.md` and `AGENTS.md` when the change affects them. Test the change and flag anything unverified.
- Test install commands from a clean checkout before publishing them.
