# Skill Picker

Type `$` at the start of a message or after a space to browse only skills. Type part of a name, then pick a result to insert Roam’s native skill mention. Press Escape to keep typing plain text. `@` still searches all mention types, and `/` still lists commands and templates.

The picker uses the same skills as `@` in the current location. It grants no access and installs no skills. If the list is empty, check **Home folder skills** and the session’s working folder.

## Installation

Both [Roam bundles](../../README.md#install-the-roam-bundle) install Skill Picker. Disable it in Plugins to keep it off across updates.

For a standalone install instead, an owner can add this folder as a local plugin source for everyone on that Pi. From the repository root with Pi Roam 1.10+ running:

```sh
pi-roam plugin install "$PWD/pi-roam/plugins/skill-picker"
```

Keep the checkout in place. To undo, run `pi-roam plugin remove "$PWD/pi-roam/plugins/skill-picker"` from the same root. The native `@` picker and installed skills remain available.
