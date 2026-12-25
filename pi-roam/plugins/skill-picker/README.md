# Skill Picker

Type `$` at the start of a message or after a space to see your most frequently picked skills first, with alphabetical ties. Browse with ↑/↓ or type part of a name to switch to Roam’s fuzzy search. Enter, Tab or a click inserts a native skill mention and counts one pick, even if you later discard the draft. Escape keeps the text without counting a pick. `@` and `/` work as usual.

Roam returns up to 20 matches per search. The initial list also includes previously picked skills outside that batch if Roam still offers them. Type more of the name to find a skill that isn’t listed. Counts stay in this browser for your Roam account, separate from Pi TUI.

The picker uses the same skills as `@` in the current location. It grants no access and installs no skills. If the list is empty, check **Home folder skills** and the session’s working folder.

## Installation

Both [Roam bundles](../../README.md#install-the-roam-bundle) install Skill Picker. Disable it in Plugins to keep it off across updates.

For a standalone install instead, an owner can add this folder as a local plugin source for everyone on that Pi. From the repository root with Pi Roam 1.10+ running:

```sh
pi-roam plugin install "$PWD/pi-roam/plugins/skill-picker"
```

Keep the checkout in place. To undo, run `pi-roam plugin remove "$PWD/pi-roam/plugins/skill-picker"` from the same root. The native `@` picker and installed skills remain available.
