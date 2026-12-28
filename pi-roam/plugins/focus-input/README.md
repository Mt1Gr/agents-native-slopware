# Focus message input

Focus the message input on the new-session screen or return to an existing draft without sending or inserting anything. The command uses Roam’s own composer focus action and command scopes. In Coding, a focused sidebar link forwards to the default pane. It doesn’t search other panes if the active one has no composer.

## Install

Both [Roam bundles](../../README.md#install-the-roam-bundle) and the sidebar update install the plugin and add **Ctrl+I** through the [shortcut defaults](../../config/README.md#shortcut-defaults). Existing conflicts and explicit removals are respected. To change it for yourself, find **Focus message input** (`mtgr.focus-input.focus`) in **Your settings → Keyboard shortcuts**.

## Verify and undo

Type a draft, move left one character, click the transcript, then press Ctrl+I twice. Typing should resume at the caret. Switch conversations and repeat. In a terminal Ctrl+I should still act as Tab; an open dialog should retain focus.

Unbind Ctrl+I in your personal shortcuts, or disable **Focus message input** in **Plugins** to keep it off across updates.

For an isolated browser test, run from `pi-roam/` after `mise run setup:roam`:

```sh
CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/focus-input/test/browser.mjs
```
