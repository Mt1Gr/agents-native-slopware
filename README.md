# Agents Native Slopware

Shared skills for coding agents and agent-specific extensions.

## Install

Choose one command. All three require Node.js 22.19+, npm, and Git.

These commands install runtime dependencies only. Git downloads the repository, including development files, but none of the commands runs [developer setup](#development) or installs mise. The shared `mise` skill is a guide, not the tool.

### Pi TUI

All 17 extensions, three prompts, the Pi Intercom skill, and all shared skills for Pi 1.10+. [Desktop control](pi/README.md#desktop-control) asks for approval each run.

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

### Pi Roam

Use Roam 1.11+ for [Worktrees](pi-roam/plugins/worktrees/README.md), included in both bundles. **By default, sending the first message in a Git project creates a worktree and runs repository setup automatically.** You can disable Worktrees per project. Managed worktrees and local branches expire after 30 days without code changes, including uncommitted and unpushed work.

Both Roam bundles install [Skill Picker](pi-roam/plugins/skill-picker/README.md) (type `$`), [Hover Archive](pi-roam/plugins/hover-archive/README.md), [Double-at](pi-roam/plugins/double-at/README.md), [Focus message input](pi-roam/plugins/focus-input/README.md) (Ctrl+I), [Selection actions](pi-roam/plugins/selection-actions/README.md), [Session navigation](pi-roam/plugins/session-nav/README.md), [Drag sessions to projects](pi-roam/plugins/session-drag/README.md), the [sidebar updater](pi-roam/plugins/slopware-updater/README.md), [lplan](pi-roam/skills/lplan/SKILL.md), `pi-roam-config`, and all shared skills including [grilling](skills/grilling/SKILL.md). They add [Amp-style shortcuts and Ctrl+L to change models](pi-roam/config/README.md#shortcut-defaults) for everyone on that Pi. Personal overrides still win. Run either command on the server host with the default Pi Roam 1.10+ instance running, `pi-roam` installed, and `curl` available.

Already using the older sidebar updater? [Rerun the Roam command once](pi-roam/README.md#install-the-roam-bundle) to upgrade the sidebar updater and install the bundled plugins. Subsequent updates take one click and can install new bundled plugins for everyone on this Pi.

```sh
curl -fsSL https://raw.githubusercontent.com/Mt1Gr/agents-native-slopware/main/pi-roam/install.sh | sh -s roam
```

Enable **Home folder skills** in Roam if disabled. Type `$lplan` or `$grilling` in the composer to verify both. Both bundles include [Roam `/desktop`](pi-roam/README.md#desktop-control) for existing apps on the conversation’s machine. No Pi TUI installation is required.

### Everything

Both bundles above, plus the shared skills in `~/.agents/skills/` for other coding agents.

```sh
curl -fsSL https://raw.githubusercontent.com/Mt1Gr/agents-native-slopware/main/pi-roam/install.sh | sh -s all
```

In [Pi TUI](pi/README.md), run `/reload` in open sessions. Use `pi config` to disable extensions such as Notify, which can show reply previews on your lock screen. In [Pi Roam](pi-roam/README.md), enable **Home folder skills** if disabled. The sidebar updater checks hourly and syncs bundled shortcuts when you click the update arrow; the separate daily timer is optional.

## Shared skills

These skills work across coding harnesses that support `SKILL.md` and shell commands. None requires Pi. **Review and grilling also require a subagent that starts with fresh context.** See [skill authors and sources](ACKNOWLEDGEMENTS.md#shared-skills) for which skills we wrote, adapted, or imported unchanged.

- [testing-with-playwright](skills/testing-with-playwright/SKILL.md) tests web apps in headless Chromium with Playwright CLI. Pi uses fresh sessions. Keep the `scripts` directory with the skill. Outside Pi, use Node.js 22.19+ and run `npm install --prefix ~/.agents/skills/testing-with-playwright/scripts --ignore-scripts` after copying it there.
- [commit](skills/commit/SKILL.md) creates scoped Git commits while preserving unrelated staged changes.
- [github](skills/github/SKILL.md) uses `gh` for issues, pull requests, reviews, and CI failures.
- [grilling](skills/grilling/SKILL.md) by Matt Pocock stress-tests a plan or idea in rounds of questions, each with a recommended answer.
- [mise](skills/mise/SKILL.md) manages project tools and runs tasks with `mise`.
- [reporting-issues](skills/reporting-issues/SKILL.md) saves a subject and message in `report.md` alongside separate redacted log excerpts when available. You review the files, attach the logs, and send the report yourself.
- [restack](skills/restack/SKILL.md) follows [Amp’s Restack workflow](https://ampcode.com/docs/orbs/shipping#restack-changes): organize committed and uncommitted changes into reviewable commits without changing the final files or pushing.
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

Install [mise](https://mise.jdx.dev/getting-started.html) 2026.12.14 or newer and Git. Pi TUI terminal tests also need tmux. Before trusting the checkout, review the [root](mise.toml), [Pi](pi/mise.toml) and [Roam](pi-roam/mise.toml) configs and the shared [mise.lock](mise.lock). Run from the repository root:

```sh
mise trust mise.toml
mise install --monorepo
mise run setup
```

Both projects inherit the Node version in `.node-version`. `mise run setup` installs each project's locked npm dependencies with lifecycle scripts disabled. It does not register the checkout with Pi, link skills, install plugins, start Roam or schedule updates. Amp orbs run this setup automatically.

At the root, `mise run setup`, `lint`, `format`, `fix`, `check` and `test` run for both projects. Inside `pi/` or `pi-roam/`, the same commands run only for that project. From anywhere, use `mise run //:check` for both or the paths below for just one. `mise tasks --all` lists every task.

For the full pre-push suite on Linux x64, run `mise run test:full` from the root after committing. It runs both projects’ checks, Roam, vendored Intercom, web tests and type checks alongside the Node and standalone Pi suites. The Git installation tests clone `HEAD`. This command downloads the standalone release and verifies its checksum. It does not filter tests by the diff.

| Development target | Set up only this target | Check your work |
| --- | --- | --- |
| [Pi TUI and shared skills](pi/README.md#development) | `mise run //pi:setup` | `mise run //pi:check` and `mise run //pi:test` |
| [Pi Roam](pi-roam/README.md#development) | `mise run //pi-roam:setup` | `mise run //pi-roam:check` and `mise run //pi-roam:test` |

`mise run check` checks without writing files. CI rejects Biome warnings, errors, formatting differences and unsorted imports. Use `mise run lint` for lint alone, `mise run format` to format files, or `mise run fix` to also organize imports and apply safe fixes. The root npm workspace covers Pi and shared skills. Roam has its own npm lockfile and Biome version.

Biome covers JavaScript, TypeScript, JSON and CSS, excluding lockfiles and `pi/vendor/`. Roam keeps the SDK's lint rules. Pi treats non-null assertions as informational and lets terminal tests match exact spacing and ANSI controls.

### Updating development dependencies

Run `mise run //:audit` to check the tool lock and look up known vulnerabilities in Node and both npm trees. Setup itself doesn't send dependency lists to audit services.

- For Node, update `.node-version`, then run `mise lock --platform linux-x64,linux-arm64,macos-x64,macos-arm64`. Review the URLs and SHA-256 checksums against Node's release before committing. A normal `mise install` requires a matching lock entry.
- For npm changes, use `mise exec -- npm install …` from the repository root or `pi-roam/`. The project environment disables install scripts and sets npm's minimum release age to two days. Plain npm outside mise does not inherit these settings. Review the relevant `package-lock.json` and rerun setup and tests.

The [48-hour delay](https://mise.jdx.dev/security.html#minimum-release-age) applies when resolving floating versions such as `latest`. It does not quarantine existing lock entries. Check publication dates for exact tool pins and review direct downloads separately. For an urgent security fix, document why the update cannot wait.

### Adding a shared skill

Put the complete skill in `skills/<name>/` and record its origin in [Acknowledgements](ACKNOWLEDGEMENTS.md#shared-skills). For outside work, credit the author, link to the exact upstream revision, and keep the required license notices inside the skill directory so they travel with standalone copies.

### Adding an agent

Create a top-level directory alongside `pi/` and link its README above. Keep its resources, dependencies, and tests together. Use a separate lockfile for development tools that the Pi TUI bundle doesn't need, as Roam does.

Pi installs from the repository root. Its `pi` manifest loads `pi/extensions`, `pi/prompts`, `skills`, and the skill bundled with `pi-intercom`, but npm also installs production dependencies from other registered workspaces. Check that impact before adding a workspace and run `npm run test:install` against the committed changes.

## Credits and license

See the [acknowledgements](ACKNOWLEDGEMENTS.md) for bundled extensions, adapted skills, and design inspirations.

[MIT](LICENSE). Existing third-party notices and licenses still apply; see the [web extension's third-party notices](pi/docs/web/THIRD_PARTY_NOTICES.md).
