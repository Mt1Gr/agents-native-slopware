# Configuration recipes

[Ctrl+L to change the session model](change-model.md) — the Roam bundles install this [default](keybindings.json) automatically.

## Shortcut defaults

To add a Pi-wide default to `roam` and `all`, edit only [keybindings.json](keybindings.json). Use the exact command ID and Roam's native `add` list. For example, this **illustrative** manifest adds a second key for the picker and a two-step shortcut for the menu:

```json
{
  "pi.providers.change-model": { "add": ["ctrl+l", "alt+shift+m"] },
  "pi.commands.open": { "add": ["ctrl+j m"] }
}
```

Entries can also be `{ "key": "…", "args": … }` for commands that accept arguments. Run `mise run test:roam` to check the shipped keys against the pinned SDK and test merging. The SDK checks syntax, not whether a plugin provides a command. Verify the command and any plugin or personal conflicts in **Your settings → Keyboard shortcuts**.

- The installer only adds keys. It skips conflicts in the Pi file, explicit removals for the same command, and full `add` lists. It checks both meanings of `mod` and treats a single key as conflicting with a sequence starting with it. Conflicting defaults invalidate the whole manifest.
- Other keys and arguments stay intact. Personal overrides still win. The installer skips device-managed files, symlinks, invalid JSON, and JSON with comments or trailing commas. It checks changed files with `pi-roam config check`.
- Update the installed checkout and rerun the bundle installer to pick up more defaults. Fetching or using the sidebar updater alone does not apply shortcuts. Deleting a default from the manifest does not delete anyone's bindings. To opt out, remove the key from the command's `add` list and put it in `remove` in the Pi file.

## Writing a recipe

Share one optional change at a time. Start with the stock behavior, explain the friction, and show the smallest change that addresses it. Include a way to verify and undo it.

For example, a shortcut recipe should name the command, explain conflicts with existing bindings, and distinguish between a personal override and a Pi-wide `keybindings.json` change. For UI-only settings, give the steps instead of inventing a config file.

Keep personal profiles, credentials, and machine-specific values out of the repository. See the [configuration skill](../skills/pi-roam-config/SKILL.md) for how to apply a recipe.
