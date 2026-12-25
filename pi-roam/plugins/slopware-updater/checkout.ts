import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const origin = "https://github.com/Mt1Gr/agents-native-slopware.git";

// Only the server chooses the checkout. The timer fetches; this never contacts a remote.
export function checkout(cwd: string) {
  async function git(...args: string[]) {
    const { stdout } = await exec("git", ["--no-optional-locks", ...args], { cwd, timeout: 15000 });
    return stdout.trim();
  }
  async function check() {
    const none = { current: "", target: "" };
    try {
      if (await git("rev-parse", "--show-prefix") !== "" ||
          await git("remote", "get-url", "origin") !== origin ||
          await git("symbolic-ref", "HEAD") !== "refs/heads/main") return none;
      const current = await git("rev-parse", "HEAD");
      const target = await git("rev-parse", "--verify", "refs/remotes/origin/main^{commit}");
      if (current === target || await git("status", "--porcelain", "--untracked-files=normal")) return none;
      await git("merge-base", "--is-ancestor", current, target);
      return { current, target };
    } catch { return none; }
  }
  let busy = false;
  async function apply(requested: string) {
    if (busy) return false;
    busy = true;
    try {
      const { target } = await check();
      if (!target || requested !== target) return false;
      await git("merge", "--ff-only", "--no-edit", "--no-overwrite-ignore", target);
      return await git("rev-parse", "HEAD") === target;
    } catch { return false; }
    finally { busy = false; }
  }
  return { check, apply };
}
