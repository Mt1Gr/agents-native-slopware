# Agents Native Slopware

Shared skills for coding agents and agent-specific extensions.

## Install

Choose one command. All three require Node.js 22.19+, npm, and Git.

### Pi TUI

All 16 extensions, both prompts, the Pi Intercom skill, and the eight shared skills for Pi 1.10+.

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

### Pi Roam

The [sidebar updater](pi-roam/plugins/slopware-updater/README.md), `pi-roam-config`, and the eight shared skills. Run either Roam command on the server host with the default Pi Roam instance running, `pi-roam` installed, and `curl` available.

```sh
curl -fsSL https://raw.githubusercontent.com/Mt1Gr/agents-native-slopware/main/pi-roam/install.sh | sh -s roam
```

### Everything

Both bundles above, plus the shared skills in `~/.agents/skills/` for other coding agents.

```sh
curl -fsSL https://raw.githubusercontent.com/Mt1Gr/agents-native-slopware/main/pi-roam/install.sh | sh -s all
```

In [Pi TUI](pi/README.md), run `/reload` in open sessions. Use `pi config` to disable extensions such as Notify, which can show reply previews on your lock screen. In [Pi Roam](pi-roam/README.md), enable **Home folder skills** if disabled. Daily fetching and shortcut changes are opt-in.

## Shared skills

These skills work across coding harnesses that support `SKILL.md` and shell commands. None requires Pi. **Review also requires a subagent that starts with fresh context.**

- [browsing-web](skills/browsing-web/SKILL.md) drives headless Chromium with Playwright CLI, including saved logins and live takeover. Keep its `scripts` directory with the skill. Outside Pi, use Node.js 22.19+ and run `npm install --prefix ~/.agents/skills/browsing-web/scripts --ignore-scripts` after copying it there.
- [commit](skills/commit/SKILL.md) creates scoped Git commits while preserving unrelated staged changes.
- [github](skills/github/SKILL.md) uses `gh` for issues, pull requests, reviews, and CI failures.
- [mise](skills/mise/SKILL.md) manages project tools and runs tasks with `mise`.
- [reporting-issues](skills/reporting-issues/SKILL.md) saves a subject and message in `report.md` alongside separate redacted log excerpts when available. You review the files, attach the logs, and send the report yourself.
- [review](skills/review/SKILL.md) uses one read-only reviewer by default. The parent can split the review by domain. Unless you request a read-only review, the parent fixes and verifies confirmed defects users can encounter without waiting for approval. The skill adapts the [Codex rubric](https://github.com/openai/codex/blob/main/codex-rs/prompts/templates/review/rubric.md) and [Earendil’s pi-review](https://github.com/earendil-works/pi-review).
- [ship](skills/ship/SKILL.md) follows [Amp’s default Ship flow](https://ampcode.com/docs/orbs/shipping#the-default-ship-flow): commit the task, rebase onto the latest base branch, run the full suite, and push to the confirmed target.
- [uv](skills/uv/SKILL.md) runs Python scripts and tests and manages dependencies with `uv`.

Copy the skill directories you want into your agent's skills directory. For example, from a clone of this repository, install all shared skills for agents that read `~/.agents/skills/`:

```sh
mkdir -p ~/.agents/skills
cp -R skills/* ~/.agents/skills/
```

Keep `mise` and `uv` side by side so their cross-references resolve. The Pi bundle already includes all shared skills.

## Development

Install [mise](https://mise.jdx.dev/getting-started.html) and Git. Pi TUI terminal tests also need tmux. Review [mise.toml](mise.toml), then run from the repository root:

```sh
mise trust mise.toml
mise install
mise run setup
```

`mise install` gets the Node version in `.node-version`. `mise run setup` installs locked dependencies in the checkout with npm lifecycle scripts disabled. It does not register the checkout with Pi, link skills, install plugins, start Roam or schedule updates. Amp orbs run this setup automatically.

| Development target | Set up only this target | Check your work |
| --- | --- | --- |
| [Pi TUI and shared skills](pi/README.md#development) | `mise run setup:pi` | `mise run test:pi` |
| [Pi Roam](pi-roam/README.md#development) | `mise run setup:roam` | `mise run check:roam` and `mise run test:roam` |

### Adding an agent

Create a top-level directory alongside `pi/` and link its README above. Keep its resources, dependencies, and tests together. Use a separate lockfile for development tools that the Pi TUI bundle doesn't need, as Roam does.

Pi installs from the repository root. Its `pi` manifest loads `pi/extensions`, `pi/prompts`, `skills`, and the skill bundled with `pi-intercom`, but npm also installs production dependencies from other registered workspaces. Check that impact before adding a workspace and run `npm run test:install` against the committed changes.

## Credits and license

See the [acknowledgements](ACKNOWLEDGEMENTS.md) for bundled extensions, adapted skills, and design inspirations.

[MIT](LICENSE). Existing third-party notices and licenses still apply; see the [web extension's third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md).
