import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const origin = "https://github.com/Mt1Gr/agents-native-slopware.git";

export function checkout(cwd: string) {
  const pending = join(cwd, ".git/slopware-pending");
  async function git(...args: string[]) {
    const { stdout } = await exec("git", ["--no-optional-locks", ...args], {
      cwd,
      timeout: 60000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout.trim();
  }
  async function valid() {
    return (
      (await git("rev-parse", "--show-prefix")) === "" &&
      (await git("remote", "get-url", "origin").catch(() => "")) === origin &&
      (await git("symbolic-ref", "HEAD")) === "refs/heads/main" &&
      !(await git("status", "--porcelain", "--untracked-files=normal"))
    );
  }
  async function check(fetch = false): Promise<{ current: string; target: string; previous?: string }> {
    const none = { current: "", target: "" };
    if (!(await valid())) return none;
    const current = await git("rev-parse", "HEAD");
    // A rollout interrupted after merge is still actionable, even offline.
    const marker = await readFile(pending, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    const [previous, merged] = marker.split(" ");
    if (merged === current && previous && /^[a-f0-9]{40,64}$/.test(previous)) {
      return { current, target: current, previous };
    }
    if (fetch) await git("fetch", "--no-tags", "origin", "refs/heads/main:refs/remotes/origin/main");
    const target = await git("rev-parse", "--verify", "refs/remotes/origin/main^{commit}");
    if (current === target || (await git("merge-base", current, target)) !== current) return none;
    // Never merge a pre-bundle revision: it cannot finish or resume preparation.
    const files = await git("ls-tree", "--name-only", target, "--", "pi-roam/prepare.sh", "pi-roam/bundle.json");
    if (files !== "pi-roam/bundle.json\npi-roam/prepare.sh") return none;
    return { current, target };
  }
  async function apply(requested: string, install: (previous: string, retry: boolean) => Promise<void>) {
    const offer = await check();
    if (!offer.target || requested !== offer.target) return false;
    if (!offer.previous) {
      await writeFile(pending, `${offer.current} ${requested}`);
      await git("merge", "--ff-only", "--no-edit", "--no-overwrite-ignore", requested);
    }
    if ((await git("rev-parse", "HEAD")) !== requested || !(await valid())) return false;
    await install(offer.previous ?? offer.current, !!offer.previous);
    await rm(pending, { force: true });
    return true;
  }
  return { check, apply };
}
