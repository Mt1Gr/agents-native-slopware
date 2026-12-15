# Agents Native Slopware

Shared skills for coding agents and agent-specific extensions.

## Shared skills

Any agent that supports `SKILL.md` and shell commands can use these skills without installing Pi.

- [commit](skills/commit/SKILL.md) creates scoped Git commits while preserving unrelated staged changes.
- [github](skills/github/SKILL.md) uses `gh` for issues, pull requests, reviews, and CI failures.
- [mise](skills/mise/SKILL.md) manages project tools and runs tasks with `mise`.
- [uv](skills/uv/SKILL.md) runs Python scripts and tests and manages dependencies with `uv`.

Copy the skill directories you want into your agent's skills directory. For example, from a clone of this repository, install all four for agents that read `~/.agents/skills/`:

```sh
mkdir -p ~/.agents/skills
cp -R skills/* ~/.agents/skills/
```

Keep `mise` and `uv` side by side so their cross-references resolve. The Pi bundle already includes all four.

## Supported agents

| Agent | What's included |
| --- | --- |
| [Pi](pi/README.md) | [Twelve extensions](pi/README.md#extensions), the four shared skills, and the [Pi Intercom skill](pi/README.md#skills). |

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

Pi installs from the repository root. Its `pi` manifest loads `pi/extensions`, `skills`, and the skill bundled with `pi-intercom`, but npm also installs production dependencies from other registered workspaces. Check that impact before adding a workspace and run `npm run test:install` against the committed changes.

## License

[MIT](LICENSE). Existing third-party notices and licenses still apply; see the [web extension's third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md).
