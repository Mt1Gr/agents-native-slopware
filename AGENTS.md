# Pi runtime compatibility

- All Pi-related code, including shared scripts outside `pi/`, must work with both Pi running on Node.js and the standalone compiled Pi binary. Verify the affected behavior in both runtimes.
- When launching a Node.js script, resolve a Node.js executable. In compiled Pi, `process.execPath` points to Pi itself.

# Pi extension UI

Load [designing-pi-tui](.agents/skills/designing-pi-tui/SKILL.md) before designing, changing or reviewing a Pi extension's terminal UI or interactions.

# Pi Roam

Before working on Pi Roam, read [pi-roam/AGENTS.md](pi-roam/AGENTS.md). Keep Roam-specific resources under `pi-roam/`, even when other agents can use them. Reserve root `skills/` for harness-independent workflows.
