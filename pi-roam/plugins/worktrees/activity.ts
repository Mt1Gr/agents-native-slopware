import type { Run } from "./types.ts";

export type Activity = { time: number; head: string; changes: string };

// Hash on the target, never sending paths or file contents back to Roam. Git can
// warn about unreadable directories and still exit zero, so reject warnings too.
const snapshot = `
set -eo pipefail
export LC_ALL=C
[ -e .git ] || { echo 'Not a worktree root' >&2; exit 1; }
git log -1 --no-show-signature --format='%H %ct' HEAD
paths() {
  git diff --no-ext-diff --no-renames --name-only -z HEAD -- &&
  git ls-files --others --exclude-standard -z
}
# Only include index blobs that differ from both HEAD and the working file.
# Staging an already observed edit must not reset the activity clock.
withIndex() {
  cat
  git --no-optional-locks status --porcelain=v2 --no-renames --untracked-files=no -z |
    while IFS= read -r -d '' record; do
      case "$record" in
        '1 '[!.][!.]*|'u '*) printf 'index:%q\\n' "$record" ;;
      esac
    done
}
exec 3>&1
{
  warnings=$(paths 2>&1 >&4)
  if [ -n "$warnings" ]; then echo "$warnings" >&2; exit 1; fi
} 4>&1 | while IFS= read -r -d '' path; do
  file=./$path
  printf '%q ' "$path"
  if [ -L "$file" ]; then
    printf 'link:'
    readlink "$file" | git hash-object --stdin
  elif [ -f "$file" ]; then
    if [ -x "$file" ]; then printf 'x'; fi
    git hash-object --no-filters -- "$file"
  elif [ ! -e "$file" ]; then
    echo deleted
    continue
  else
    echo 'Cannot inspect non-file worktree change' >&2
    exit 1
  fi
  stat -c %Y "$file" 2>/dev/null >&3 || stat -f %m "$file" >&3
done | sort -u | withIndex | git hash-object --stdin
`;

export async function activity(run: Run, root: string, previous?: Activity): Promise<Activity> {
  const output = await run(root, ["bash", "-c", snapshot]);
  const [head, committed, ...times] = output.trim().split(/\s+/);
  const changes = times.pop();
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  if (!oid.test(head) || !changes || !oid.test(changes) || !/^\d+$/.test(committed)) {
    throw new Error("Incomplete worktree snapshot");
  }
  if (previous?.head === head && previous.changes === changes) return previous;

  const now = Date.now();
  let latest = previous?.head !== head ? Number(committed) * 1000 : 0;
  for (const time of times) latest = Math.max(latest, Number(time) * 1000);
  // Deletions, renames and edits that preserve timestamps may have no usable date.
  const time = previous && latest > previous.time && latest <= now ? latest : now;
  return { time, head, changes };
}

export async function setup(run: Run, root: string): Promise<"skipped" | "succeeded"> {
  const config = await run(root, ["sh", "-c", "if [ -f t3.json ]; then cat t3.json; else echo '{}'; fi"]);
  const { scripts } = JSON.parse(config) as { scripts?: { runOnWorktreeCreate?: boolean; command?: string }[] };
  const script = scripts?.find((entry) => entry.runOnWorktreeCreate === true);
  let argv: string[];
  if (script) {
    if (!script.command?.trim()) throw new Error("Missing t3.json worktree setup command");
    argv = ["sh", "-c", script.command];
  } else {
    const executable = await run(root, [
      "sh",
      "-c",
      "if [ -f .agents/setup ] && [ -x .agents/setup ]; then echo yes; fi",
    ]);
    if (!executable.trim()) return "skipped";
    argv = ["./.agents/setup"];
  }
  await run(root, argv, 600_000);
  return "succeeded";
}
