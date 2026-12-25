---
name: ship
description: Lands the current task’s Git changes on the latest base branch. Use when asked to “ship it” or land the work, not for a local commit, a readiness check, a deployment, or a package release.
---

Ship directly to the base branch unless the user or project specifies another workflow. If a pull request is required, push a feature branch and follow the project’s review process instead. Respect a branch-only request without opening a PR or merging.

1. Identify the remote and target from the request or project instructions. Otherwise use the remote’s default branch, not necessarily the current branch’s upstream. Ask if the destination is ambiguous.
2. Inspect staged, unstaged and untracked changes. Commit only this task’s work. Fetch the target and inspect every outgoing commit, even if the worktree was clean. If unrelated work would ship or interfere with the rebase, isolate the task in a clean worktree or ask about scope. If the changes already landed, report that without pushing.
3. Rebase onto the fetched target. Resolve mechanical conflicts. If a resolution affects behavior, show the proposed resolution and ask before continuing.
4. Run the full project test suite on the rebased result. Fix regressions, commit the fixes and rerun. Discount a failure only if the same check fails the same way on the exact fetched base in a clean worktree. Report those failures separately.
5. Review the final outgoing diff. Unless the user already approved the exact destination, confirm it before pushing. For direct delivery, use `git push <remote> HEAD:refs/heads/<base>`. If the base advanced, fetch, rebase and retest before retrying. Never force-push or bypass branch protection.
6. Verify the remote branch contains the tested commit. Report the branch and commit, or link the PR and distinguish it from a merge. Say what checks failed or could not run.
