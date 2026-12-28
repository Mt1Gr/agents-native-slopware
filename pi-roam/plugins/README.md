# Plugins

[Auto Rename](autorename/README.md) names a session from its first prompt or, on command, the current conversation.

[Archive on hover](hover-archive/README.md) — archive a session beside its Coding sidebar menu.

[Double-at session picker](double-at/README.md) — type `@@` to search across projects, see working sessions and insert a native mention.

[Focus message input](focus-input/README.md) — return to the conversation draft at the caret with Ctrl+I.

[Personal YOLO](personal-yolo/README.md) gives all session agents Global Admin on a single-owner Pi. Shared sessions become private. Off by default.

[Selection actions](selection-actions/README.md) lets you reply to a passage or copy it as plain text or Markdown.

[Drag sessions to projects](session-drag/README.md) lets you move a session by dropping it on a project in the desktop Coding sidebar.

[Session navigation](session-nav/README.md) — switch sessions in Coding sidebar order with Ctrl+Alt+↑/↓.

[Shortcut hints](shortcut-hints/README.md) shows active shortcuts while you hold Ctrl or ⌘ and adds Choose project to the new session composer.

[Skill Picker](skill-picker/README.md) lists skills and prompt templates by frequency when you type `$` in the composer.

[Slopware updater](slopware-updater/README.md) — an owner-only update button in the Coding sidebar.

Use one directory per native Pi Roam plugin. Keep the manifest (`plugin.json`), entry point (`plugin.ts`), source, documentation, and tests together. Keep kind definitions with the plugin that owns them.

Add every new plugin to [bundle.json](../bundle.json) for both installers and sidebar updates. Test from a clean Git checkout.
