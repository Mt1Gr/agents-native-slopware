# Contributing to Pi Roam

## This is not a Pi Roam fork

This repository collects optional additions that work with Pi Roam. Keep each one usable on its own, without requiring changes to Pi Roam itself.

## Native Pi Roam first

Check the closest built-in feature and matching docs. Try settings first, then public plugin APIs. Explain any workaround before building it.

## Where to put your contribution

Choose the simplest way to share what you found. For example, if a built-in setting solves the problem, document it in `config/` instead of writing a plugin.

| If you need… | Use |
| --- | --- |
| An existing setting | `config/` recipe with scope, verification and undo steps |
| A reusable request | `prompts/` |
| A procedure that needs judgment | Choose by what the skill manages, not which agent runs it. Use a dedicated Pi TUI or Pi Roam skill for procedures specific to that interface. <br>Put general procedures in a global skill under `skills/<name>/SKILL.md` at the repository root. |
| New behavior | `plugins/<name>/` |

## Before submitting

- Ship every plugin and shortcut ready to use after either copy-paste install (`roam` or `all`) or a sidebar update. Register plugins in `bundle.json` (except the updater, installed by `prepare.sh`) and shortcuts in `config/keybindings.json`. Verify all three paths without manual setup and respect existing overrides.
- Work in the checkout. Never commit credentials or live data. Don’t change a running Pi or shared defaults without permission.
- Update `README.md` and `AGENTS.md` when the change affects them. Test the change and flag anything unverified.
- Test install commands from a clean checkout before publishing them.
