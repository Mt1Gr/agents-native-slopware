import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { connection } from "./connection.ts";
import { choose } from "./panel.ts";
import { runtime, state } from "./protocol.mjs";

const name = "pi-schedule.service";
export const unit = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd/user", name);
const marker = "# Managed by Pi Schedule";
const execute = promisify(execFile);
const ctl = (...args: string[]) => execute("systemctl", ["--user", ...args], { timeout: 15000 });

function quote(value: string) {
  if (/[\r\n]/.test(value)) throw new Error("Invalid systemd path");
  return JSON.stringify(value.replaceAll("%", "%%").replaceAll("$", () => "$$"));
}

// Packaged Pi is its own executable. Ask Node for the path behind any version-manager shim.
async function resolveNode(): Promise<string> {
  try {
    const { stdout } = await execute("node", ["-p", "JSON.stringify([process.execPath, process.versions.node])"], { timeout: 15000 });
    const [path, version] = JSON.parse(stdout);
    const [major, minor] = version.split(".").map(Number);
    if (isAbsolute(path) && (major > 22 || major === 22 && minor >= 19)) return path;
  } catch (cause) {
    throw new Error("Schedule could not run node. Make sure Node 22.19+ is on Pi's PATH.", { cause });
  }
  throw new Error("Schedule requires Node 22.19+ on Pi's PATH.");
}

export async function setup(ctx: ExtensionContext) {
  const [piMajor, piMinor] = VERSION.split(".").map(Number);
  if (process.platform !== "linux" || piMajor < 1 || piMajor === 1 && piMinor < 10) {
    throw new Error("Schedule requires Linux, Node 22.19+ and Pi 1.10+.");
  }
  const node = await resolveNode();
  await execute("flock", ["--version"]);
  await ctl("show-environment");
  const service = fileURLToPath(new URL("./service.mjs", import.meta.url));
  const contents = `${marker}
[Unit]
Description=Pi scheduled prompts

[Service]
ExecStart=${quote(node)} ${quote(service)}
UMask=0077
Restart=on-failure

[Install]
WantedBy=default.target
`;
  if (existsSync(unit) && !readFileSync(unit, "utf8").startsWith(marker)) throw new Error(`Unmanaged unit: ${unit}`);
  const choice = await choose(ctx, `Enable Pi Schedule for this user?\n${unit}\n${contents}\nSocket: ${runtime}\nState: ${state}`, ["Back", "Enable service"]);
  if (choice !== "Enable service") return false;
  mkdirSync(dirname(unit), { recursive: true });
  const changed = !existsSync(unit) || readFileSync(unit, "utf8") !== contents;
  if (changed) writeFileSync(unit, contents, { mode: 0o600 });
  await ctl("daemon-reload");
  await ctl("enable", name);
  await ctl(changed ? "restart" : "start", name);
  return true;
}

export async function uninstall(peer: ReturnType<typeof connection>) {
  if (!readFileSync(unit, "utf8").startsWith(marker)) throw new Error(`Unmanaged unit: ${unit}`);
  await peer.request("uninstall");
  try {
    await ctl("disable", "--now", name);
  } catch (error) {
    if (peer.token) await peer.request("abortUninstall");
    throw error;
  }
  rmSync(unit);
  await ctl("daemon-reload");
}
