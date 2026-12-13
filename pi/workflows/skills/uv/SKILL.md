---
name: uv
description: Runs Python scripts, tests and dependency changes with uv. Use for Python environments, pyproject.toml, uv.lock and standalone scripts.
---

Check project instructions and lockfiles first. Keep existing build backends and dependency managers unless asked to migrate.

- In a locked uv project, use `uv run --locked pytest` or `uv run --locked python script.py` to catch stale locks without rewriting them. Use `uv sync --locked` to reproduce the environment.
- For intentional dependency changes use `uv add PACKAGE` or `uv add --dev PACKAGE`. Review both the manifest and lock diff.
- For a one-off outside the project environment use `uv run --no-project --with PACKAGE script.py`. For a reusable standalone script use `uv init --script script.py` then `uv add --script script.py PACKAGE` to store dependencies inline. Run it with `uv run script.py`.
- For a syntax check without bytecode use `uv run --no-project python -m ast FILE >/dev/null`.
- For a new pure Python library use `uv init --lib --build-backend uv NAME`. Let the installed uv choose the compatible backend range.
