import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname } from "node:path";

export function checkout(cwd: string): Promise<{ project: string; branch?: string }> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel", "--abbrev-ref", "HEAD"],
      { cwd, timeout: 1500 },
      (error, stdout) => {
        // Git still prints the directories before failing on an unborn HEAD.
        const [common, root, ref] = stdout.trimEnd().split(/\r?\n/);
        if (!root) return resolve({ project: cwd === homedir() ? "~" : basename(cwd) || cwd });
        // Linked worktrees share the main checkout's Git directory.
        const project = basename(basename(common) === ".git" ? dirname(common) : root) || cwd;
        resolve({ project, branch: !error && ref !== "HEAD" ? ref : undefined });
      },
    );
  });
}
