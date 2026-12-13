# Agents Native Slopware

One Pi package provides five [extensions](pi/extensions) and three [skills](pi/skills). Use `pi config` to enable or disable individual resources, then run `/reload`.

## Install

With Pi 1.10+ and Node 22.19+, install from GitHub:

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

Alternatively, install from a checkout so `/reload` picks up your edits:

```sh
npm ci --ignore-scripts
pi install "$PWD"
```

Choose one install method. Remove any previous `pi/workflows` and `pi/web` package entries with `pi remove` before switching. The package enables all five extensions by default, including the Python shortcuts and notification previews. To try just one extension from a checkout, run `pi -e ./pi/extensions/subagents/index.ts` without installing the package.

## Extensions and skills

- [Subagents](pi/docs/subagents/README.md) delegates work to up to four agents in separate tmux sessions. Install `tmux` and open `/tasks` to inspect, steer or resume them. They share your files and permissions.
- [Pi Web](pi/docs/web/README.md) provides `web_search` and `web_fetch` without API keys. Use `/web` to see provider status.
- Thinking Arrows moves through the current model's supported effort levels with Shift+↑ and Shift+↓. It stops at the limits. Use Pi's Ctrl+S to save the level as your default.
- Interactive Pi sessions send an OSC 777 notification with up to 200 characters of the final reply after retries and follow-ups finish. Aborted runs and Subagents children stay silent. Previews may appear on your lock screen.
- Install `uv` on PATH. In Pi's Bash tool, including calls from codemode, bare `python` and `python3` use `uv run python`. Bare `pip`, `pip3`, `poetry` and direct `python -m pip`, `venv` and `py_compile` calls suggest alternatives. These are shell conveniences, not enforcement: explicit paths, child scripts and manual shell commands keep their normal behavior.
- Use `/skill:commit`, `/skill:github` or `/skill:uv` for scoped commits, GitHub checks and Python project or script workflows.

## Development

Each extension has an `index.ts` under `pi/extensions/<name>` and tests under `pi/test/<name>`. The Web workspace declares its own parsing dependencies. Run `npm test` from the root for the offline suites. See [Subagents tests](pi/test/subagents/README.md) for optional timers and Intercom checks, and [Web development](pi/docs/web/README.md#development) for type checks and live requests.
