# Agents Native Slopware

Shared skills for coding agents and agent-specific extensions.

[Report an issue](mailto:marcepan@dotmail.com?subject=%5Bagents-native-slopware%5D%20&body=What%20I%20tried%3A%20%0D%0AWhat%20happened%3A%20%0D%0AWhat%20I%20expected%3A%20) or email **marcepan@dotmail.com** with what you tried, what happened, and what you expected. Leave out secrets and private code.

## Shared skills

These skills work across coding harnesses that support `SKILL.md` and shell commands. None requires Pi. **Review also requires a subagent that starts with fresh context.**

- [browsing-web](skills/browsing-web/SKILL.md) drives headless Chromium with Playwright CLI, including saved logins and live takeover. Keep its `scripts` directory with the skill. Outside Pi, use Node.js 22.19+ and run `npm install --prefix ~/.agents/skills/browsing-web/scripts --ignore-scripts` after copying it there.
- [commit](skills/commit/SKILL.md) creates scoped Git commits while preserving unrelated staged changes.
- [github](skills/github/SKILL.md) uses `gh` for issues, pull requests, reviews, and CI failures.
- [mise](skills/mise/SKILL.md) manages project tools and runs tasks with `mise`.
- [reporting-issues](skills/reporting-issues/SKILL.md) drafts a report about this bundle. Approve sending through a connected email account, or get a local `report.md` and separate redacted `.log` excerpts when available. Review and attach any logs yourself.
- [review](skills/review/SKILL.md) uses one read-only reviewer by default. The parent can split the review by domain. Unless you request a read-only review, the parent fixes and verifies confirmed defects users can encounter without waiting for approval. The skill adapts the [Codex rubric](https://github.com/openai/codex/blob/main/codex-rs/prompts/templates/review/rubric.md) and [Earendil’s pi-review](https://github.com/earendil-works/pi-review).
- [uv](skills/uv/SKILL.md) runs Python scripts and tests and manages dependencies with `uv`.

Copy the skill directories you want into your agent's skills directory. For example, from a clone of this repository, install all shared skills for agents that read `~/.agents/skills/`:

```sh
mkdir -p ~/.agents/skills
cp -R skills/* ~/.agents/skills/
```

Keep `mise` and `uv` side by side so their cross-references resolve. The Pi bundle already includes all shared skills.

## Supported agents

| Agent | What's included |
| --- | --- |
| [Pi](pi/README.md) | [Fifteen extensions](pi/README.md#extensions), [two prompt templates](pi/README.md#prompt-templates), the seven shared skills, and the [Pi Intercom skill](pi/README.md#skills). |

## Install the Pi bundle

For Pi 1.10+ with Node.js 22.19+ and Git:

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

Pi enables the entire bundle by default. Notify uses [terminal status in Herdr Core and Rex](pi/README.md#terminal-status-and-notifications) and sends desktop notifications with reply previews elsewhere. Use `pi config` to choose what loads, then `/reload` in an open Pi session. See the [Pi guide](pi/README.md) for prerequisites, [single-extension setup](pi/README.md#enable-just-one-extension), and updates.

## Development

From the repository root, run `npm ci --ignore-scripts` once, then `npm test` to run the offline tests across npm workspaces. To work on Pi alone, see [Pi development](pi/README.md#development).

### Adding an agent

Create a top-level directory alongside `pi/` and link its README above. Keep its resources, dependencies, and tests together. Add npm packages to the root `workspaces` list explicitly and update the shared lockfile.

Pi installs from the repository root. Its `pi` manifest loads `pi/extensions`, `pi/prompts`, `skills`, and the skill bundled with `pi-intercom`, but npm also installs production dependencies from other registered workspaces. Check that impact before adding a workspace and run `npm run test:install` against the committed changes.

## Credits and license

See the [acknowledgements](ACKNOWLEDGEMENTS.md) for bundled extensions, adapted skills, and design inspirations.

[MIT](LICENSE). Existing third-party notices and licenses still apply; see the [web extension's third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md).
