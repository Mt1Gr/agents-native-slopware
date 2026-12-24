# Native configuration

Use the same Pi selector on every command. `pi-roam paths --json` identifies the config directory. `pi-roam config` reports active layers and problems. Inspect output locally; it can include private paths. Do not copy command output into the repository.

- `keybindings.json`: per-command `add` and `remove` lists. Precedence, lowest first: command defaults, device policy, this Pi, personal overrides. The file sets defaults for everyone on this Pi.
- `pi.json`: review `plugins.on`, `plugins.off`, and `plugins.sources` separately. File-managed sources and switches differ from those managed through the Plugins page.
- `models.json` and `mcp.json`: exclude by default. If requested, reconstruct only reviewed non-secret fields and supported secret references.

Use `pi-roam plugin sources` and `pi-roam plugin list` on a running Pi to distinguish installed sources from built-ins. Never copy managed plugin caches or stored data. Consult the installed `pi.control` and `pi.commands` docs for supported formats.

## Shortcut recipes

- [Ctrl+L to change the session model](../../../config/change-model.md): `pi.providers.change-model` opens the picker. Check whether the browser reserves Ctrl+L before assuming a successful config check means the key reaches Pi Roam.
