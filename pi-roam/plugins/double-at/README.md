# Double-at session picker

Type `@@` at the start of a word in the composer. The second `@` focuses a small search popover at the caret. Continue typing a session title or project name. Use ↑/↓ then Enter or Tab, or click a row, to replace `@@` with a native session mention. Escape cancels the shortcut and removes the two signs. Backspace in an empty search returns to ordinary `@` suggestions.

If the search finishes with no results, Tab cancels the shortcut like Escape and returns focus to the draft.

The current project comes first, then other projects by recent activity. Global sessions appear under **Without a project**. Within each group, working sessions come first with Roam’s live working mark. The current session and unnamed sessions are omitted.

- Empty search: sessions active in the past 24 hours plus any still working. On Mondays the window starts at Friday midnight in local time.
- Typed search: all matching sessions visible to you, regardless of age. Seeing a session does not grant your agent access to it. A mention references the session, not its transcript.

The stock suggestion list groups by mention type, so the plugin uses Roam’s popover and command groups with Elanor’s search controls. It subscribes to `RolePlaces` activity only while open. It doesn't replace the composer or its ordinary `@` sources.

## Verify and undo

With named sessions in two projects, type `see @@`. Check the current group appears first. Start a run in another session and check its mark clears when it finishes. Search by the other project's name, select a session and check that `see ` and a single session chip remain. Disable `mtgr.double-at` to remove the shortcut.
