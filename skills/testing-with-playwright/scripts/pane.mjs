import { execFile } from "node:child_process";
import { access, constants, mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

async function executable(name) {
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const file = resolve(dir, name);
    try {
      await access(file, constants.X_OK);
      if ((await stat(file)).isFile()) return file;
    } catch {
      /* Not executable here. */
    }
  }
}

async function run(bin, ...args) {
  try {
    const { stdout } = await execute(bin, args, { timeout: 10000 });
    return stdout;
  } catch (error) {
    throw new Error(`${bin} ${args[0]} failed: ${error.stderr?.trim() || error.message}`);
  }
}

// Only the script path goes to the host. In particular, Herdr types pane run
// into a shell, so keep both the URL and executable out of its command text.
const launcher = `set -eu
umask 077
export HOME="$(dirname "$0")"
cd "$HOME"
{
  IFS= read -r viewer
  IFS= read -r url
} < target
rm target
export XDG_CONFIG_HOME="$HOME/config" XDG_DATA_HOME="$HOME/data"
export XDG_CACHE_HOME="$HOME/cache" XDG_STATE_HOME="$HOME/state"
export AGENT_SKILLS_HOME="$HOME/skills" HERDR_CONFIG_PATH="$HOME/herdr.toml"
export TERMINAL_BROWSER_CONFIG_DIR="$HOME/config/terminal-browser" TERMINAL_BROWSER_APPDATA="$HOME/profile"
export DO_NOT_TRACK=1 TERMINAL_BROWSER_NO_TELEMETRY=1
# v0.19 keys its daemon by runtime directory, and Unix socket paths are short.
runtime=$(mktemp -d /tmp/pi-view.XXXXXXXX)
export XDG_RUNTIME_DIR="$runtime"
trap 'rm -rf "$runtime"' EXIT
"$viewer" open "$url"
`;

export async function launchPane(url, dir) {
  const { TMUX, STY, HERDR_PANE_ID, HERDR_BIN_PATH, HC_TERMINAL_ID, REX_BLOCK, REX_BIN_DIR } = process.env;
  if (TMUX || STY || process.platform === "win32") return false;
  const anchors = [HERDR_PANE_ID, HC_TERMINAL_ID, REX_BLOCK].filter((id) => id?.trim());
  if (anchors.length !== 1) return false;
  const [anchor] = anchors;
  const viewer = await executable("terminal-browser");
  if (!viewer)
    throw new Error("Offer to install Terminal Browser (terminal-browser 0.19.0) on PATH for future splits.");
  const host =
    anchor === HERDR_PANE_ID
      ? HERDR_BIN_PATH || "herdr"
      : anchor === HC_TERMINAL_ID
        ? "herdr-app"
        : REX_BIN_DIR
          ? join(REX_BIN_DIR, "rex")
          : "rex";
  const bin = await executable(host);
  if (!bin) return false;
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url) || /[\r\n\0]/.test(url + viewer)) {
    throw new Error("Browser pane requires a valid HTTP(S) URL and single-line viewer path.");
  }

  let pane;
  if (anchor === HERDR_PANE_ID) {
    const config =
      process.env.HERDR_CONFIG_PATH ||
      join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr", "config.toml");
    const settings = await readFile(config, "utf8").catch(() => "");
    if (!/^\s*kitty_graphics\s*=\s*true\s*(?:#.*)?$/m.test(settings)) {
      throw new Error(
        "Offer to enable kitty_graphics = true under [terminal] in Herdr and restart it for future splits.",
      );
    }
  }
  if (anchor === HC_TERMINAL_ID) {
    const { spaces } = JSON.parse(await run(bin, "ls"));
    pane = spaces
      ?.flatMap((space) => space.tabs ?? [])
      .flatMap((tab) => tab.terminals ?? [])
      .find((t) => t.terminal === anchor)?.pane;
    if (!pane?.trim()) return false;
  }

  const home = await mkdtemp(resolve(dir, "viewer-"));
  const state = join(home, "state", "terminal-browser");
  await mkdir(state, { recursive: true });
  // Even `open` links skills on first use and tries to edit Herdr's config.
  await writeFile(join(state, "skills-choice"), "no\n");
  await writeFile(join(home, "herdr.toml"), "[experimental]\nkitty_graphics = true\n");
  await writeFile(join(home, "target"), `${viewer}\n${url}\n`, { mode: 0o600 });
  const script = join(home, "open.sh");
  await writeFile(script, launcher, { mode: 0o600 });
  const argv = ["/bin/sh", script];
  const narrow = Number(process.stdout.columns || process.env.COLUMNS || 160) < 140;
  const direction = narrow ? "down" : "right";
  if (anchor === HERDR_PANE_ID) {
    const split = await run(
      bin,
      "pane",
      "split",
      "--current",
      "--direction",
      direction,
      "--no-focus",
      "--env",
      `PI_BROWSER_LAUNCH=${script}`,
    );
    const id = JSON.parse(split).result?.pane?.pane_id;
    if (!id || id === anchor) throw new Error("Herdr split did not return a new pane ID.");
    await run(bin, "pane", "run", id, 'exec /bin/sh "$PI_BROWSER_LAUNCH"');
  } else if (pane) {
    await run(bin, "do", "pane.split", "--direction", direction, "--pane", pane, "--argv", JSON.stringify(argv));
  } else {
    await run(
      bin,
      "split",
      "--block",
      anchor,
      "--split",
      narrow ? "below" : "right",
      "--shell=none",
      "--focus=false",
      "--",
      ...argv,
    );
  }
  return true;
}
