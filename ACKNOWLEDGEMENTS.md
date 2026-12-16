# Acknowledgements

Thanks to the [Pi](https://github.com/earendil-works/pi) maintainers and the authors whose extensions, skills, and designs shaped this project.

## Bundled extensions

The [Pi bundle](pi/README.md#extensions) loads these upstream packages directly. See the [Pi manifest](pi/package.json) for the pinned versions.

- [Nico Bailon’s pi-intercom](https://github.com/nicobailon/pi-intercom) provides local session messaging and the Intercom skill. We customize how incoming messages appear in Pi.
- [Earendil’s pi-claude-code](https://github.com/earendil-works/pi-claude-code) provides the Claude Code subscription integration.

## Adapted workflows and skills

- [Armin Ronacher’s agent-stuff](https://github.com/mitsuhiko/agent-stuff) (`mitsupi`) was the starting point for Notify and the `commit`, `github`, and `uv` skills.
- The [review skill](skills/review/SKILL.md) adapts the [OpenAI Codex review rubric](https://github.com/openai/codex/blob/main/codex-rs/prompts/templates/review/rubric.md) and [Earendil’s pi-review](https://github.com/earendil-works/pi-review).
- We wrote the `mise` skill using the [official mise documentation](https://mise.jdx.dev/).

## Design and implementation references

| Extension | What informed our implementation |
| --- | --- |
| Side chat | [T3 Code](https://github.com/pingdotgg/t3code) inspired the short side conversations and reference-only handoff. [Amp](https://ampcode.com/) inspired the terminal popup. |
| Tool Preview | [Amp](https://ampcode.com/) inspired the expandable summaries of completed tool calls. [pi-codemode-compact](https://github.com/iamxeph/pi-codemode-compact) highlighted how much space Code Mode output can take up. |
| Thread Picker and Schedule | Amp’s `@@` thread mentions and its terminal workflow for scheduling prompts. |
| Skill Picker | The `$` skill picker in the [Codex CLI](https://github.com/openai/codex). |
| Subagents | [Claude Code](https://github.com/anthropics/claude-code) inspired the task panel and keyboard navigation. The original prototype credited Mario for the execution model and Nico for task supervision. |
| Pi Web | [OpenCode](https://github.com/anomalyco/opencode) informed how we connect to search providers and remember provider cooldowns within a session. See the [third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md) for the source files and license. |
| Auto Rename | Pi’s bundled `examples/extensions/session-name.ts` example. |
