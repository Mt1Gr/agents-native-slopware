---
name: restack
description: Reorganizes committed and uncommitted Git changes into logical, reviewable commits. Use when asked to restack, split a large diff, or clean up commit history before review, not to update the base branch or ship changes.
---

Rewrite local history only. Keep the same merge base and final file contents. Never push as part of a restack.

1. Identify the base branch from the request, PR, or project defaults. Find its merge base with HEAD. Inspect the commits and full diff since that point, plus staged, unstaged, and untracked changes. Ask if the boundary is unclear or unrelated work is mixed in.
2. Save the original HEAD and capture the intended final Git tree, including in-scope uncommitted files, before rewriting. Use a temporary index so the original staging stays intact until verification. Leave unrelated changes out and preserve their staging.
3. Group changes by purpose and order them by dependency. Split mixed commits by hunk, fold fixes into the change they correct, and keep tests and docs with the behavior they cover. For example, put a behavior-preserving rename before the fix that uses the new name. Keep a single coherent change together. If the history already fits and nothing needs committing, leave it alone.
4. Build the new series from the merge base in a detached worktree. Give each commit a concise subject in the repository’s style. Preserve authorship and attribution. Inspect each diff and run relevant checks at each step so no commit depends on a later fix.
5. Compare the new tip’s tree ID with the saved tree ID. If they differ, inspect the diff and correct the series before moving the original branch. Confirm the original checkout hasn’t changed under you, then adopt the verified series and check the remaining status. Report the commits in review order, any checks you couldn’t run, and the original HEAD for recovery.
