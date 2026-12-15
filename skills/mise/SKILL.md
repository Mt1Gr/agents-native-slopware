---
name: mise
description: Uses mise for project tools, environment variables and tasks across languages. Use when setting up a repo, resolving missing or mismatched CLIs, or running builds, tests and lint in a mise project.
---

Check the target directory and its parents for `mise.toml`, `.mise.toml`, `.mise/` or `.tool-versions`. Follow the repo's documented workflow. If mise reports untrusted config, review it and ask before granting trust. Config can execute code.

- From the target package, use `mise config ls` and `mise ls --current` to see which files and versions apply. Check `mise which TOOL` when the shell finds the wrong binary.
- Discover tasks with `mise tasks ls`. Prefer a matching task such as `mise run test` so its setup, dependencies and environment run too.
- For a command without a task, use `mise exec -- COMMAND` (short form `mise x -- COMMAND`). Pi's non-interactive shell may skip activation. In a locked uv project, for example, run `mise x -- uv run --locked pytest`.
- Install missing declared tools with `mise install`. For a one-off tool, use `mise x node@24 -- node --version`. Use `mise use node@24` only to change project config intentionally. Leave global settings alone.

For new toolchains, prefer mise for runtimes and CLIs. Keep application dependencies in the language's package manager. For Python, follow the [uv skill](../uv/SKILL.md).

[Coding agents](https://mise.jdx.dev/agents.html) · [Configuration](https://mise.jdx.dev/configuration.html) · [CLI](https://mise.jdx.dev/cli/)
