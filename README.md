# Agents Native Slopware

Extensions and skills for coding agents. Each supported agent has its own directory with installation instructions, code, and tests.

## Supported agents

| Agent | What's included |
| --- | --- |
| [Pi](pi/README.md) | [Twelve extensions](pi/README.md#extensions) for reply length, session naming, project paths, tool previews, subagents, thread mentions, session messaging, Claude Code subscriptions, web access, skill selection, thinking controls, and notifications. [Five skills](pi/README.md#skills) for commits, GitHub, mise, Intercom, and uv. |

## Install

For Pi 1.10+ with Node.js 22.19+ and Git:

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

Pi enables the entire bundle by default. Notify uses [terminal status in Herdr Core and Rex](pi/README.md#terminal-status-and-notifications) and sends desktop notifications with reply previews elsewhere. Use `pi config` to choose what loads, then `/reload` in an open Pi session. See the [Pi guide](pi/README.md) for prerequisites, [single-extension setup](pi/README.md#enable-just-one-extension), and updates.

## Development

From the repository root, run `npm ci --ignore-scripts` once, then `npm test` to run the offline tests across npm workspaces. To work on Pi alone, see [Pi development](pi/README.md#development).

### Adding an agent

Create a top-level directory alongside `pi/` and link its README above. Keep its resources, dependencies, and tests together. Add npm packages to the root `workspaces` list explicitly and update the shared lockfile.

Pi installs from the repository root. Its `pi` manifest loads `pi/extensions`, `pi/skills`, and the skill bundled with `pi-intercom`, but npm also installs production dependencies from other registered workspaces. Check that impact before adding a workspace and run `npm run test:install` against the committed changes.

## License

[MIT](LICENSE). Existing third-party notices and licenses still apply; see the [web extension's third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md).
