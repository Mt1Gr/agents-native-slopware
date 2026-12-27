import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

export async function openPane(cwd: string, file: string) {
  const { TMUX, STY, HERDR_PANE_ID, HERDR_BIN_PATH, HC_TERMINAL_ID, REX_BLOCK, REX_BIN_DIR } = process.env;
  if (TMUX || STY || process.platform === "win32") return false;
  if ([HERDR_PANE_ID, HC_TERMINAL_ID, REX_BLOCK].filter((id) => id?.trim()).length !== 1) return false;
  const direction = (process.stdout.columns ?? 160) < 140 ? "down" : "right";
  const options = { timeout: 10000 };
  // Herdr types pane run into a shell. Pass paths as data, never as command text.
  if (HERDR_PANE_ID) {
    const bin = HERDR_BIN_PATH || "herdr";
    const { stdout } = await execute(
      bin,
      [
        "pane",
        "split",
        "--current",
        "--direction",
        direction,
        "--focus",
        "--cwd",
        cwd,
        "--env",
        `PI_SIDE_FILE=${file}`,
      ],
      options,
    );
    const id = JSON.parse(stdout).result?.pane?.pane_id;
    if (!id || id === HERDR_PANE_ID) return false;
    await execute(bin, ["pane", "run", id, 'exec pi --session "$PI_SIDE_FILE"'], options);
  } else {
    const argv = ["/bin/sh", "-c", 'cd "$1" && exec pi --session "$2"', "pi", cwd, file];
    if (HC_TERMINAL_ID) {
      const { stdout } = await execute("herdr-app", ["ls"], options);
      const { spaces }: { spaces: { tabs: { terminals: { terminal: string; pane: string }[] }[] }[] } =
        JSON.parse(stdout);
      const pane = spaces
        .flatMap((space) => space.tabs ?? [])
        .flatMap((tab) => tab.terminals ?? [])
        .find((t) => t.terminal === HC_TERMINAL_ID)?.pane;
      if (!pane?.trim()) return false;
      await execute(
        "herdr-app",
        ["do", "pane.split", "--direction", direction, "--pane", pane, "--argv", JSON.stringify(argv)],
        options,
      );
    } else {
      await execute(
        REX_BIN_DIR ? join(REX_BIN_DIR, "rex") : "rex",
        [
          "split",
          "--block",
          REX_BLOCK!,
          "--split",
          direction === "down" ? "below" : "right",
          "--shell=none",
          "--focus=true",
          "--",
          ...argv,
        ],
        options,
      );
    }
  }
  return true;
}
