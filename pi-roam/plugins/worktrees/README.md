# Worktrees

Start a Git session in its own linked worktree on the selected machine. Choose Current folder to use the original checkout instead.

**Use trusted repositories.** Opening a Git project starts a checkout immediately, even before sending a message. By default the first `t3.json` script marked `runOnWorktreeCreate` runs without approval, otherwise an executable `.agents/setup` runs. Setup runs alongside the agent. No dependencies, secrets or ignored files are copied from the original checkout.

**After 30 days without code changes, cleanup removes the managed worktree and local branch, including uncommitted, ignored and unpushed work.** This includes drafts, archived sessions and open sessions. Messages do not extend the deadline. Each checkout ages independently. A scan at startup and daily compares HEAD and non-ignored changes. Edits reverted between scans may go undetected. Remote backups survive. Resuming after expiry can restore the checkout from trunk, not lost edits.

## Start and manage a task

On a POSIX machine with Git and Bash, open a Git project in Coding. **New worktree** fetches the default branch of `origin`. If unavailable, explicitly choose the cached default, or the local default when no origin exists. The original branch, index and files stay in place.

For an unnamed managed worktree, the plugin asks the session model for a technical branch name of up to four words. This extra request uses the first 4,000 characters of your first message and can incur model charges. If naming fails, the plugin uses words from your message. Collisions get a number.

Use the Work on row or the **Worktrees** command on the start screen to search, share, rename or remove a checkout. The picker warns when another session or its subagents are working. Renaming leaves the path and session title alone. External linked worktrees allow manual removal only, keeping their branch. Both manual removal and automatic cleanup skip checkouts containing another Git checkout, even in ignored directories.

Ask the agent to add sibling repositories by name or other checkouts by absolute path. Code Mode exposes `tools.mtgr.worktrees.worktrees` with `list({})`, `add({ paths: ["api", "types"] })`, `inspect({})` and `retry({ path })` for failed setup. Check the returned errors and setup states. Changes and new terminals follow the primary folder. Give commands in other repositories explicit paths. The optional `$ship` skill handles delivery. The plugin never pushes.

## Settings and removal

Worktrees live in `~/.pi-roam/worktrees/` on the selected machine. The Roam server stores its inventory in `~/.pi-roam/worktrees-state/`. In that directory, set `settings.json` to `{"default":{"days":30,"setup":false}}` to disable automatic setup. Replace `default` with a Roam person ID for an individual override. Use 1–30 whole days. Lowering the threshold applies to existing checkouts at the next scan.

Disable **Worktrees** in Plugins to restore stock startup and stop scheduled cleanup. Existing worktrees remain. The plugin uses the public `StartComposer` slot to gate session creation while retaining Roam’s transcript composer. Another plugin replacing the same slot may conflict.
