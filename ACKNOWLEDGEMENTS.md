# Acknowledgements

Thanks to the [Pi](https://github.com/earendil-works/pi) maintainers and the authors whose extensions, skills, and designs shaped this project.

## Bundled extensions

The [Pi bundle](pi/README.md#extensions) includes code from these projects.

- [Nico Bailon’s pi-intercom](https://github.com/nicobailon/pi-intercom) provides local session messaging and the Intercom skill. Our [MIT-licensed copy](pi/vendor/pi-intercom/LICENSE) adds replies-only inboxes and opt-in follow-ups.
- [Earendil’s pi-claude-code](https://github.com/earendil-works/pi-claude-code) provides the Claude Code subscription integration.

## Shared skills

| Origin | Skills | Authors and sources |
| --- | --- | --- |
| Written here | `testing-with-playwright`, `mise`, `reporting-issues`, `restack`, `ship` | Project contributors. `mise` follows the [official mise documentation](https://mise.jdx.dev/). `restack` and `ship` follow [Amp’s Restack and Ship workflows](https://ampcode.com/docs/orbs/shipping#restack-changes). |
| Adapted | `commit`, `github`, `uv` | [Armin Ronacher’s agent-stuff](https://github.com/mitsuhiko/agent-stuff) (`mitsupi`). |
| Adapted | `review` | [OpenAI’s Codex review rubric](https://github.com/openai/codex/blob/main/codex-rs/prompts/templates/review/rubric.md) and [Earendil’s pi-review](https://github.com/earendil-works/pi-review). |
| Imported unchanged | `grilling` | [Matt Pocock’s grilling skill](https://github.com/mattpocock/skills/tree/688f28b1fffc493a91d0d92f4a41ec1a8a853194/skills/productivity/grilling) ([MIT](skills/grilling/LICENSE)). |

## Design and implementation references

| Extension | What informed our implementation |
| --- | --- |
| Notify | [Armin Ronacher’s agent-stuff](https://github.com/mitsuhiko/agent-stuff) (`mitsupi`) was the starting point for Notify. |
| Side chat | [T3 Code](https://github.com/pingdotgg/t3code) inspired the short side conversations and reference-only handoff. [Amp](https://ampcode.com/) inspired the terminal popup. |
| Tool Preview | [Amp](https://ampcode.com/) inspired the expandable summaries of completed tool calls. [pi-codemode-compact](https://github.com/iamxeph/pi-codemode-compact) highlighted how much space Code Mode output can take up. |
| Thread Picker and Schedule | Amp’s `@@` thread mentions and its terminal workflow for scheduling prompts. |
| Skill Picker | The `$` skill picker in the [Codex CLI](https://github.com/openai/codex). |
| Subagents | [Claude Code](https://github.com/anthropics/claude-code) inspired the task panel and keyboard navigation. The original prototype credited Mario for the execution model and Nico for task supervision. |
| Pi Web | [OpenCode](https://github.com/anomalyco/opencode) informed how we connect to search providers and remember provider cooldowns within a session. See the [third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md) for the source files and license. |
| Auto Rename | Pi’s bundled `examples/extensions/session-name.ts` example. |
