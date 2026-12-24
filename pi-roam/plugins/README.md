# Plugins

Use one directory per native Pi Roam plugin. Keep the manifest (`plugin.json`), entry point (`plugin.ts`), source, documentation, and tests together. Keep kind definitions with the plugin that owns them.

Before publishing the first plugin, validate discovery from the repository root (`chord.plugins` in `package.json`), dependency impact on Pi TUI, and installation from a clean Git checkout. A directory here alone does not register a plugin.
