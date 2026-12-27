import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { type ExtensionContext, VERSION } from "@earendil-works/pi-coding-agent";
import { readCapabilities, writeCapabilities } from "./capabilities.mjs";
import { choose } from "./choose.ts";
import type { Capability, Peer } from "./connection.ts";
import { client, socketPath, state, unit } from "./protocol.mjs";

const name = basename(unit);
const marker = "# Managed by Pi Schedule";
const description = "Description=Pi automation";
const execute = promisify(execFile);
const ctl = (...args: string[]) => execute("systemctl", ["--user", ...args], { timeout: 15000 });

function quote(value: string) {
  if (/[\r\n]/.test(value)) throw new Error("Invalid systemd path");
  return JSON.stringify(value.replaceAll("%", "%%").replaceAll("$", () => "$$"));
}

// Packaged Pi is its own executable. Ask Node for the path behind any version-manager shim.
async function resolveNode(): Promise<string> {
  try {
    const { stdout } = await execute("node", ["-p", "JSON.stringify([process.execPath, process.versions.node])"], {
      timeout: 15000,
    });
    const [path, version] = JSON.parse(stdout);
    const [major, minor] = version.split(".").map(Number);
    if (isAbsolute(path) && (major > 22 || (major === 22 && minor >= 19))) return path;
  } catch (cause) {
    throw new Error("Could not run node. Make sure Node 22.19+ is on Pi's PATH.", { cause });
  }
  throw new Error("Pi automation requires Node 22.19+ on Pi's PATH.");
}

function managedUnit() {
  const contents = readFileSync(unit, "utf8");
  if (!contents.startsWith(`${marker}\n`)) throw new Error(`Unmanaged unit: ${unit}`);
  return contents;
}

async function enable(capability: Capability | "both", upgrade: boolean) {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const lock = openSync(join(state, "lock"), "a", 0o600);
  try {
    // Share the host's storage lock: never snapshot open databases or overwrite live flags.
    try {
      execFileSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", lock] });
    } catch (error) {
      if (upgrade || !existsSync(socketPath))
        throw new Error("Automation storage is still in use. Retry setup.", { cause: error });
      const peer = client(
        socketPath,
        () => {},
        () => {},
      );
      try {
        // A separate setup session must not impersonate the foreground session.
        const token = await peer.request("hello", {
          session: randomUUID(),
          temporary: true,
          cwd: state,
          tree: state,
          file: "/dev/null",
        });
        await peer.request("enable", { token, capability });
        return;
      } finally {
        peer.close();
      }
    }
    const previous = readCapabilities(state);
    if (upgrade) {
      const backup = mkdtempSync(`${state}-backup-`);
      cpSync(state, join(backup, basename(state)), { recursive: true });
    }
    writeCapabilities(state, {
      schedule: capability !== "background" || (previous?.schedule ?? upgrade),
      background: capability !== "schedule" || !!previous?.background,
    });
  } finally {
    closeSync(lock);
  }
}

export async function setup(ctx: ExtensionContext, capability: Capability, bothLoaded: boolean) {
  const [piMajor, piMinor] = VERSION.split(".").map(Number);
  if (process.platform !== "linux" || piMajor < 1 || (piMajor === 1 && piMinor < 10)) {
    throw new Error("Pi automation requires Linux, Node 22.19+ and Pi 1.10+.");
  }
  const node = await resolveNode();
  await execute("flock", ["--version"]);
  await ctl("show-environment");
  const service = fileURLToPath(new URL("./service.mjs", import.meta.url));
  const contents = `${marker}
[Unit]
${description}

[Service]
ExecStart=${quote(node)} ${quote(service)}
UMask=0077
Restart=on-failure

[Install]
WantedBy=default.target
`;
  const before = existsSync(unit) ? managedUnit() : undefined;
  const upgrade = before !== undefined && !before.includes(`\n${description}\n`);
  const label = capability === "schedule" ? "Schedule" : "Background";
  const action = `Enable ${label}`;
  const both = "Enable both";
  const warning = upgrade
    ? `\nStops the old service and backs up closed state to ${state}-backup-… before upgrading.`
    : "";
  const choice = await choose(
    ctx,
    `Enable Pi ${label} for this user?${warning}\n${unit}\n${contents}\nSocket: ${socketPath}\nState: ${state}`,
    ["Back", action, ...(bothLoaded ? [both] : [])],
  );
  if (choice !== action && !(bothLoaded && choice === both)) return false;
  if ((existsSync(unit) ? managedUnit() : undefined) !== before) throw new Error("Unit changed. Retry setup.");
  if (upgrade) await ctl("stop", name);
  await enable(choice === both ? "both" : capability, upgrade);
  mkdirSync(dirname(unit), { recursive: true });
  if (before !== contents) writeFileSync(unit, contents, { mode: 0o600 });
  await ctl("daemon-reload");
  await ctl("enable", name);
  await ctl("start", name);
  return true;
}

export async function uninstall(peer: Peer, capability: Capability) {
  managedUnit();
  const { last } = await peer.request("uninstall", { capability });
  if (!last) return false;
  try {
    await ctl("disable", "--now", name);
    writeCapabilities(state, { schedule: false, background: false });
    rmSync(unit);
    await ctl("daemon-reload");
    return true;
  } catch (error) {
    if (peer.token) await peer.request("abortUninstall");
    throw error;
  }
}
