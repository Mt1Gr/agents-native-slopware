# Biome

- Run `mise run //:check` for both projects from anywhere. Inside `pi/` or `pi-roam/`, `mise run check` checks only that project. Roam uses its own SDK configuration and Biome version.

# Pi runtime compatibility

- All Pi-related code, including shared scripts outside `pi/`, must work with both Pi running on Node.js and the standalone compiled Pi binary. Verify the affected behavior in both runtimes.
- When launching a Node.js script, resolve a Node.js executable. In compiled Pi, `process.execPath` points to Pi itself.

# Earendil product UI

- Follow the host product’s closest built-in feature for interactions, configured keybindings and focus behavior.
- For web UI, use [Elanor](https://elanor.earendil.com/) React components and the product’s `semantic.*` tokens (e.g. [Pi](https://elanor.earendil.com/api/tokens/pi/index.json)). Check the [source](https://github.com/earendil-works/elanor) for implementation details.
- Load [designing-pi-tui](.agents/skills/designing-pi-tui/SKILL.md) before designing, changing or reviewing a Pi extension's terminal UI or interactions. Use `@earendil-works/pi-tui` primitives and Pi’s active theme instead of porting Elanor styles to the terminal.

# Pi Roam

Before working on Pi Roam, read [pi-roam/AGENTS.md](pi-roam/AGENTS.md). Keep Roam-specific resources under `pi-roam/`, even when other agents can use them. Reserve root `skills/` for harness-independent workflows.
