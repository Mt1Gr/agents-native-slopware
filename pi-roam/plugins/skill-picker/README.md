# Skill Picker

Type `$` at the start of a message to see separate **Skills** and **Prompt templates** groups. The group with your most frequently picked item comes first. Each group sorts by usage, with alphabetical ties. Type part of a name to switch to Roam’s fuzzy search and bring the best match’s group to the top. After a space, `$` offers only skills.

Browse across groups with ↑/↓. Enter, Tab or a click inserts a native skill mention or a template command such as `/fix-cr-findings `. Add any arguments before sending.

Each pick counts even if you later discard the draft. Escape keeps the text without counting a pick. Counts stay in this browser for your Roam account, separate from Pi TUI. A template and a skill with the same name have independent counts.

Roam returns up to 20 matches of each kind per search. The initial list also includes previously picked items outside those batches if Roam still offers them. If an item is missing, type more of its name or check **Home folder skills**, **Home folder templates** and the session’s working folder.

`@` works as usual. `/` suggests commands only, and you can still type a template command in full. Roam has no setting to move just the template suggestions, so the plugin temporarily redirects Roam’s template source while the composer is mounted. Disabling the plugin restores the native list.

## Installation

Both [Roam bundles](../../README.md#install-the-roam-bundle) install Skill Picker. Disable it in Plugins to keep it off across updates.

For a standalone install instead, an owner can add this folder as a local plugin source for everyone on that Pi. From the repository root with Pi Roam 1.10+ running:

```sh
pi-roam plugin install "$PWD/pi-roam/plugins/skill-picker"
```

Keep the checkout in place. To undo, run `pi-roam plugin remove "$PWD/pi-roam/plugins/skill-picker"` from the same root. The native `@` picker and installed skills remain available.
