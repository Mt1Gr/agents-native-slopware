# Agents Native Slopware

My Pi extensions and skills, bundled so I can reinstall them in one go.

## Prerequisites

You need **Pi 1.10+**, **Node.js 22.19+**, and **Git** for the GitHub install.

For the features you use:

- `tmux` for subagents
- `uv` on your `PATH` for Python shortcuts and the `uv` skill
- GitHub CLI (`gh`) for the GitHub skill
- A terminal that supports OSC 777 for desktop notifications

## Install

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

All six extensions start enabled. Run `pi config` to disable any extensions or skills you don't want, then run `/reload` in Pi.

Tool Preview replaces `pi-codemode-compact`. If you installed Compact separately, run `pi remove npm:pi-codemode-compact` before reloading. Enable only one Code Mode preview renderer at a time.

**Reply previews may appear on your lock screen.** Disable Notify to keep them private.

<details>
<summary>Switching from the old packages?</summary>

Before installing, use `pi remove` to remove the old `pi/workflows` and `pi/web` entries.

</details>

<details>
<summary>Install from a local checkout instead</summary>

From the repository root, run:

```sh
npm ci --ignore-scripts
pi install "$PWD"
```

Run `/reload` in Pi to pick up edits. To try one extension without installing the package, replace the `pi install` command with `pi -e ./pi/extensions/subagents/index.ts`.

</details>

## Extensions

| Extension | What it does |
| --- | --- |
| Tool Preview | Show ✓ for successful Code Mode actions and ✗ for failures, even when the script catches an error. Click a row for details or press Ctrl+O for all output, including text-only warnings. |
| [Subagents](pi/docs/subagents/README.md) | Run up to four agents that share your files and permissions. Use `/tasks` to inspect, steer, or resume them. |
| [Pi Web](pi/docs/web/README.md) | Search with `web_search` and read pages with `web_fetch`. Check providers with `/web`. |
| Thinking Arrows | Change thinking effort with Shift+↑ or Shift+↓. Save the default with Ctrl+S. |
| Notify | Show up to 200 characters of the final reply in a desktop notification. |
| [Python shortcuts](pi/docs/uv/README.md) | Run `python` and `python3` through `uv` in Pi’s Bash tool. |

## Skills

- `/skill:commit` creates a Git commit scoped to the changes you choose.
- `/skill:github` checks issues, pull requests, reviews, and CI runs.
- `/skill:uv` manages Python projects, dependencies, and scripts.

## Development

Run `npm test` from the repository root for offline tests. See [Subagents tests](pi/test/subagents/README.md) for optional checks and [Web development](pi/docs/web/README.md#development) for type checks and live requests.

### Amp orbs

Amp runs `.agents/setup` for fresh orbs to install the locked npm dependencies
and tmux if missing. It puts the workspace's `pi` on `PATH` and registers this
checkout as a Pi package for the orb user. Start `pi` and use `/reload` after
editing extensions or skills.

Run `pi --no-session` for a fresh conversation without saving its history.
It still shares settings and workspace files. Use regular `pi` to debug
subagents because they require a persistent parent session. Setup leaves
authentication to you. For scripted scenarios without a model account, run
`npm test` or see the [subagent tests](pi/test/subagents/README.md).

Amp snapshots the prepared environment. New orbs using a matching snapshot skip
setup and reuse the installed dependencies. When a snapshot is stale, Amp updates
the checkout and reruns setup; npm reuses its download cache. Waking a paused orb
does not reinstall dependencies, so no `.agents/resume` script is needed.
