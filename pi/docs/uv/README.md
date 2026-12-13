# Python shortcuts

Install `uv` on your `PATH`. The extension changes how Pi’s Bash tool runs Python commands, including calls from codemode.

| Command | What happens |
| --- | --- |
| `python`, `python3` | Run `uv run python` with the same arguments. |
| `pip`, `pip3`, `python -m pip` | Suggest `uv add` or `uv run --with`. |
| `poetry` | Suggest `uv add`, `uv sync`, or `uv run`. |
| `python -m venv` | Suggest `uv venv`. |
| `python -m py_compile` | Suggest `uv run python -m ast FILE >/dev/null` for a syntax check. |

Commands that suggest an alternative exit with status 1 without running it. The `-m` rules also apply to `python3` when `-m` is the first argument.

The shortcuts use Bash functions. Explicit paths such as `/usr/bin/python`, child scripts, and commands you type in your own terminal keep their normal behavior.
