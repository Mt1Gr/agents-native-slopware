# Ctrl+L to change the session model

Stock Pi Roam 1.10.0 offers **Change model…** in the command menu without a dedicated shortcut. Bind Ctrl+L to open the model picker directly, as in Pi TUI. This opens a choice; it does not set a default model.

## Choose one scope

- **Just you:** Open **Your settings → Keyboard shortcuts**, find **Change model…**, check for conflicts, and use **+** to add `ctrl+l`. Type the key name if the browser intercepts the press.
- **Everyone on this Pi:** Merge the following into `keybindings.json` in the config folder reported by `pi-roam paths`. Preserve other bindings, including any existing `add` and `remove` entries. Run `pi-roam config check` to confirm Pi read the binding. Personal overrides still take precedence.

```json
{
  "pi.providers.change-model": { "add": ["ctrl+l"] }
}
```

## Verify and undo

Focus the chat composer in a session where you can change models. Press Ctrl+L and look for the model list. Escape closes it without changing models. An embedded terminal handles its own control keys. If your browser focuses the address bar, the shortcut never reaches Pi Roam. Use Ctrl+K → **Change model…** or choose another unreserved key.

To undo, remove only `ctrl+l` from the same layer where you added it. For the file, remove the command entry if it is now empty and rerun `pi-roam config check`.
