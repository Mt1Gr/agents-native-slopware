# Configuration recipes

## Shortcut defaults

The `roam` and `all` bundles add these shortcuts for everyone on the default Pi. They bring Amp navigation to Roam without replacing native keys like Ctrl+K for the command menu or Ctrl+; then an arrow for pane focus.

| Shortcut | Action in the desktop Coding app |
| --- | --- |
| Enter | Steer Pi (unchanged) |
| Ctrl+Enter | [Queue a follow-up](composer.md) |
| Alt+Enter | Open New session |
| Alt+J | Choose a project in New session via [Shortcut hints](../plugins/shortcut-hints/README.md) |
| Alt+Shift+Enter | [Send to people, or to Pi in chat mode](composer.md) in a shared session |
| Ctrl+I | [Focus the message input](../plugins/focus-input/README.md) at the saved caret |
| Ctrl+L | [Change the session model](change-model.md) |
| Ctrl+O | Open or close the command menu |
| Ctrl+B or Ctrl+G, then B | Show or hide the sidebar. Use the two-step shortcut in the composer, which consumes Ctrl+B. |
| Ctrl+Shift+F | Browse files in the current session |
| Ctrl+Shift+E | Open the archive dialog for the current session |
| Ctrl+G, then I | Pin or unpin the current session |
| Ctrl+Alt+↑ / ↓ | Previous / next [sidebar session](../plugins/session-nav/README.md), wrapping at the ends |
| Ctrl+Alt+← / → | Previous / next tab in the focused pane group (requires two or more tabs) |

To verify, click the transcript in the Coding app and press Ctrl+B twice. The sidebar should return to its original state. In the composer, press Ctrl+G, release it, then press B. Repeat the sequence to toggle back. Use I instead of B to pin and unpin a session. An embedded terminal keeps control keys such as Ctrl+G. The browser or OS may also intercept shortcuts, even in an installed web app.

For personal changes, use **Your settings → Keyboard shortcuts**. For either toggle, change both commands (Show/Hide sidebar or Pin/Unpin session). Roam only activates one at a time, so the installer allows these pairs to share an identical key.

## Maintaining the bundle

To add a Pi-wide default to `roam` and `all`, edit only [keybindings.json](keybindings.json). Use the exact command ID and Roam’s native `add` list. Commands with a `remove` list and commands taking over those keys form one atomic swap: if a conflict or list limit blocks one, the installer skips the entire swap. For example, this **illustrative** manifest adds a second key for the picker and a two-step shortcut for the menu:

```json
{
  "pi.providers.change-model": { "add": ["ctrl+l", "alt+shift+m"] },
  "pi.commands.open": { "add": ["ctrl+j m"] }
}
```

Entries can also be `{ "key": "…", "args": … }` for commands that accept arguments. Run `mise run test:roam` to check the shipped keys against the pinned SDK and test merging. The SDK checks syntax, not whether a plugin provides a command. Verify the command and any plugin or personal conflicts in **Your settings → Keyboard shortcuts**.

- The installer syncs bundled keys. It skips conflicts in the Pi file, explicit removals for the same command, and full lists. It checks both meanings of `mod` and treats a single key as conflicting with a sequence starting with it. Conflicting defaults invalidate the whole manifest.
- Other keys and arguments stay intact. Personal overrides still win. The installer skips device-managed files, symlinks, invalid JSON, and JSON with comments or trailing commas. It checks changed files with `pi-roam config check`.
- Click the sidebar update arrow or rerun either bundle command to sync additions, changes and removals. Fetching alone does not apply shortcuts. `slopware-keybindings.json` beside the Pi file tracks exact `add` and `remove` entries installed by the bundle. On first sync, a file matching the current or previous manifest in full is treated as stock. In mixed files, pre-existing entries stay local. Editing a tracked key or its arguments releases ownership. To opt out, remove the key from the command's `add` list and put it in `remove` in the Pi file.

## Writing a recipe

Share one optional change at a time. Start with the stock behavior, explain the friction, and show the smallest change that addresses it. Include a way to verify and undo it.

For example, a shortcut recipe should name the command, explain conflicts with existing bindings, and distinguish between a personal override and a Pi-wide `keybindings.json` change. For UI-only settings, give the steps instead of inventing a config file.

Keep personal profiles, credentials, and machine-specific values out of the repository. See the [configuration skill](../skills/pi-roam-config/SKILL.md) for how to apply a recipe.
