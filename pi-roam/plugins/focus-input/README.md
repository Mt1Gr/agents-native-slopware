# Focus message input

Return to the active conversation’s draft without sending or inserting anything. The command uses Roam’s own composer focus action and command scopes. In Coding, a focused sidebar link forwards to the default pane. It doesn’t search other panes if the active one has no composer.

## Install and bind for yourself

With Pi Roam 1.11 running, from the repository root:

```sh
pi-roam plugin install "$PWD/pi-roam/plugins/focus-input"
```

Apply the pending plugin change in **Plugins**. Under **Your settings → Keyboard shortcuts**, find **Focus message input** (`mtgr.focus-input.focus`), add **Ctrl+I** and check for conflicts. No shortcut is assigned by default. This is a standalone folder plugin, not part of the bundles; keep the checkout in place.

## Verify and undo

Type a draft, move left one character, click the transcript, then press Ctrl+I twice. Typing should resume at the caret. Switch conversations and repeat. In a terminal Ctrl+I should still act as Tab; an open dialog should retain focus.

Remove the personal shortcut to unbind it. To uninstall, remove the folder source in **Plugins** and apply.

For an isolated browser test, run from `pi-roam/` after `mise run setup:roam`:

```sh
CHROMIUM_BIN=/usr/bin/chromium node --import @earendil-works/pi-roam/v1/testing/register plugins/focus-input/test/browser.mjs
```
