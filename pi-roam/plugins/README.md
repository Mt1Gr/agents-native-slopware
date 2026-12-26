# Plugins

[Archive on hover](hover-archive/README.md) — archive a session beside its Coding sidebar menu.

[Double-at session picker](double-at/README.md) — type `@@` to search across projects, see working sessions and insert a native mention.

[Focus message input](focus-input/README.md) — return to the conversation draft at the caret with a personal shortcut.

[Selection actions](selection-actions/README.md) lets you reply to a passage or copy it as plain text or Markdown.

[Session navigation](session-nav/README.md) — switch sessions in Coding sidebar order with Ctrl+Alt+↑/↓.

[Skill Picker](skill-picker/README.md) lists skills and prompt templates by frequency when you type `$` in the composer.

[Slopware updater](slopware-updater/README.md) — an owner-only update button in the Coding sidebar.

Use one directory per native Pi Roam plugin. Keep the manifest (`plugin.json`), entry point (`plugin.ts`), source, documentation, and tests together. Keep kind definitions with the plugin that owns them.

Before publishing a combined bundle, validate discovery from the repository root (`chord.plugins` in `package.json`), dependency impact on Pi TUI, and installation from a clean Git checkout. A directory here alone does not register a plugin.
