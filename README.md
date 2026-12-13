# Agents Native Slopware

[Subagents](pi/docs/subagents/README.md) lets Pi delegate work to up to four agents in separate tmux sessions.
Open `/tasks` to inspect, steer, or resume them. Subagents share your files and permissions.

With `pi` and `tmux` on your PATH, install and run `/reload` in Pi:

```sh
pi install git:github.com/Mt1Gr/agents-native-slopware
```

From a checkout, try `pi -e "$PWD/pi/extensions/subagents/index.ts"` or run [the tests](pi/test/subagents/README.md) with `npm test`.

## Optional Pi workflows

Install [workflows](pi/workflows) separately from a checkout with `pi install ./pi/workflows` and run `/reload`. Keep the checkout in place. This package replaces the `notify` and `uv` extensions and `commit`, `github` and `uv` skills from mitsupi. Remove `npm:mitsupi` first if those are the only resources you use from it.

- Interactive Pi sessions send an OSC 777 notification with up to 200 characters of the final reply after retries and follow-ups finish. Aborted runs and Subagents children stay silent. Previews may appear on your lock screen.
- Install `uv` on PATH. In Pi's Bash tool, including calls from codemode, bare `python` and `python3` use `uv run python`. Bare `pip`, `pip3`, `poetry` and direct `python -m pip`, `venv` and `py_compile` calls suggest alternatives. These are shell conveniences, not enforcement: explicit paths, child scripts and manual shell commands keep their normal behavior.
- Use `/skill:commit`, `/skill:github` or `/skill:uv` for scoped commits, GitHub checks and Python project or script workflows.
