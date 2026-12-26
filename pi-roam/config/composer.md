# Ctrl+Enter to queue a follow-up

Stock Roam queues with Alt+Enter and sends to the other recipient with Mod+Enter. The `roam` and `all` installers and sidebar updates [swap the shortcuts](keybindings.json) for everyone on the default Pi. Ctrl means Control even on a Mac. Enter stays on **Send message**.

The swap removes both stock bindings because Queue takes precedence when two commands match. A conflicting local shortcut or explicit opt-out blocks the whole swap. Personal overrides still take precedence. Check **Your settings → Keyboard shortcuts** for **Yours** and **Also on** before sending sensitive messages.

## Verify

Use a desktop session with chat mode off, Pi working and no suggestion list open. Use harmless messages: **Alt+Shift+Enter can send to people**. Older bundles used Alt+Enter for this. The chat toggle and alternate recipient require another person with permission to send.

| Key | Expected action |
| --- | --- |
| Enter | **Queued (steer)** during the current run. |
| Ctrl+Enter | **Queued (follow-up)** for after the run. |
| Alt+Shift+Enter | **Chat** to people. Turn chat mode on and repeat to send to Pi instead. |
| Alt+Enter | Open **New session** without sending. |

Roam 1.10.0 hardcodes the stock hints in the Send menu even after remapping. Check the actual transcript labels instead.

## Restore stock shortcuts

- **Just you:** In **Your settings → Keyboard shortcuts**, remove Alt+Enter from **New session**, Ctrl+Enter from **Queue message** and Alt+Shift+Enter from **Send to Pi in chat mode, to people otherwise**. Add Alt+Enter to Queue and Mod+Enter to Send other. Reset those personal changes to use the bundle again.
- **Everyone on this Pi:** In the default Pi's `keybindings.json` (see `pi-roam paths`), remove `alt+enter` from `pi.coding.new-session` and undo the bundled `add` and `remove` pairs for `pi.transcript.queue` and `pi.transcript.send-other`. Keep `"ctrl+enter"` in the queue command's `remove` list to opt out of future swaps. Preserve unrelated entries and run `pi-roam config check`.
