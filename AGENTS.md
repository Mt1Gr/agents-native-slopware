# Pi runtime compatibility

- All Pi-related code, including shared scripts outside `pi/`, must work with both Pi running on Node.js and the standalone compiled Pi binary. Verify the affected behavior in both runtimes.
- When launching a Node.js script, resolve a Node.js executable. In compiled Pi, `process.execPath` points to Pi itself.

# Pi extension UI

Load [designing-pi-tui](.agents/skills/designing-pi-tui/SKILL.md) before designing, changing or reviewing a Pi extension's terminal UI or interactions.
