# Worktrees

Start a Git session in its own linked worktree on the selected machine. Choose Current folder to use the original checkout instead.

**Use trusted repositories.** Opening a project or drafting a message only checks whether the folder uses Git. With **New worktree** selected, sending the first message starts checkout creation. The first `t3.json` script marked `runOnWorktreeCreate` runs without approval, otherwise an executable `.agents/setup` runs. Setup runs alongside the agent. No dependencies, secrets or ignored files are copied from the original checkout.

**After 30 days without code changes, cleanup removes the managed worktree and local branch, including uncommitted, ignored and unpushed work.** This includes drafts, archived sessions and open sessions. Messages do not extend the deadline. Each checkout ages independently. A scan at startup and daily compares HEAD and non-ignored changes. Edits reverted between scans may go undetected. Remote backups survive. Resuming after expiry can restore the checkout from trunk, not lost edits.

## Choose a project default

In **Project Settings → Share → Worktrees**, a Roam owner can change the mode for everyone in that project. Other projects using the same folder keep their own mode. The **Project worktree mode** command on the project's start screen changes the same setting.

- Auto (default) offers worktrees only inside Git working trees, including subdirectories.
- Enabled asks for a Git folder if the selected folder isn't one. It never initializes a repository.
- Disabled uses the selected folder directly, even for a Git-backed notes or writing project.

New sessions in plain folders or disabled projects get no Worktrees picker, setup, naming request, agent tools or instructions. Changing modes doesn't move sessions or delete existing worktrees. Already managed checkouts keep their expiry policy.

## Start and manage a task

On a POSIX machine with Git and Bash, open a Git project in Coding. When you send, **New worktree** fetches the default branch of `origin`. If unavailable, your message stays in the composer. Choose the cached default, or the local default when no origin exists, then send again. The original branch, index and files stay in place.

After `git init`, if there’s no `origin` and no local branch has a commit, choose **Use current folder** to start without a commit. The session will edit your original files directly. To keep isolation, leave **New worktree** selected and choose **Retry** once a base commit is available.

For an unnamed managed worktree, the plugin asks the session model for a technical branch name of up to four words. This extra request uses the first 4,000 characters of your first message and can incur model charges. If naming fails, the plugin uses words from your message. Collisions get a number.

Use the Work on row or the **Worktrees** command on the start screen to search, share, rename or remove a checkout. The picker warns when another session or its subagents are working. Renaming leaves the path and session title alone. External linked worktrees allow manual removal only, keeping their branch. Both manual removal and automatic cleanup skip checkouts containing another Git checkout, even in ignored directories.

Ask the agent to add sibling repositories by name or other checkouts by absolute path. Code Mode exposes `tools.mtgr.worktrees.worktrees` with `list({})`, `add({ paths: ["api", "types"] })`, `inspect({})` and `retry({ path })` for failed setup. Check the returned errors and setup states. Changes and new terminals follow the primary folder. Give commands in other repositories explicit paths. The optional `$ship` skill handles delivery. The plugin never pushes.

## Settings and removal

In **Global Settings → This Pi**, owners can turn **Worktree setup** on or off for new checkouts and set **Worktree cleanup** to 1–30 days. Lowering the threshold applies to existing checkouts at the next scan.

Worktrees live in `~/.pi-roam/worktrees/` on the selected machine. The Roam server stores its inventory in `~/.pi-roam/worktrees-state/`. Global Settings edits the `default` entry in `settings.json` there. An individual entry keyed by Roam person ID, such as `{"days":30,"setup":false}`, takes precedence and survives edits to the defaults.

Disable **Worktrees** in Plugins to restore stock startup and stop scheduled cleanup. Existing worktrees remain. The plugin uses the public `StartComposer` slot to gate session creation while retaining Roam’s transcript composer. Another plugin replacing the same slot may conflict.
