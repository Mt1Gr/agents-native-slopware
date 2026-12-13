---
name: commit
description: Creates scoped Git commits with Conventional Commit subjects. Use when asked to commit changes or draft a commit message.
---

Review `git status --short`, the working diff and the staged diff. Treat named paths as a limit. Preserve unrelated staged work: for whole files use `git commit --only -- <paths>` after staging new files. This includes unstaged edits in those paths, so check for mixed changes first. Ask when ownership of a hunk is unclear.

Follow repository rules. Otherwise use an imperative subject of at most 72 characters, without a final period, e.g. `fix(tasks): resume the selected session`. Add a body only to explain a decision or consequence. Skip automatic trailers and sign-offs.

Check the resulting commit and remaining status. Push only when requested.
