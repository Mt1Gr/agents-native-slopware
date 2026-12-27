import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative as relativePath } from "node:path";
import { isDeepStrictEqual } from "node:util";

// prepare.sh validates the manifest and selects plugins supported by this server.
const plugins = process.argv.slice(4);
const share = join(homedir(), ".local/share");
const sidebar = process.argv[2] === "update";
const legacy = (name) => [join(share, `mtgr.${name}`), join(share, "mtgr", name)];
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8" }).trim();
const rows = () => JSON.parse(run("pi-roam", "plugin", "list", "--json")).plugins;
const sources = () => JSON.parse(run("pi-roam", "plugin", "sources", "--json")).sources;
const install = (path) => console.log(run("pi-roam", "plugin", "install", path, "--yes"));

// Compare every entry, including ignored files and empty directories. Standalone copies often omitted test/.
function snapshot(path) {
  if (realpathSync(path) !== path) return null;
  const entries = readdirSync(path, { recursive: true, withFileTypes: true });
  const actual = new Map();
  for (const item of entries) {
    const file = join(item.parentPath, item.name);
    const entry = relativePath(path, file);
    const stat = lstatSync(file);
    if (stat.isDirectory()) actual.set(entry, "040000");
    else if (stat.isFile() && stat.nlink === 1) {
      actual.set(
        entry,
        `${stat.mode & 0o111 ? "100755" : "100644"} blob ${run("git", "hash-object", "--no-filters", file)}`,
      );
    } else return null;
  }
  return actual;
}

function pristine(actual, relative) {
  if (!actual) return false;
  for (const revision of run("git", "log", "--format=%H", "HEAD", "--", relative).split("\n")) {
    if (!revision || !run("git", "ls-tree", revision, relative)) continue;
    const expected = new Map();
    for (const line of run("git", "ls-tree", "-rt", `${revision}:${relative}`).split("\n")) {
      const [info, entry] = line.split("\t");
      if (!actual.has("test") && (entry === "test" || entry.startsWith("test/"))) continue;
      expected.set(entry, info.startsWith("040000 ") ? "040000" : info);
    }
    if (isDeepStrictEqual(actual, expected)) return true;
  }
  return false;
}

// The previous updater already calls the incoming prepare.sh. Never let its CLI change a different Pi.
if (sidebar && !plugins.some((name) => legacy(name).some(existsSync))) process.exit(0);
if (sidebar && run("pi-roam", "status").match(/^\s*pid\s+(\d+)\s*$/m)?.[1] !== process.argv[3]) {
  console.warn("Skipping standalone plugins: updater is not running on the default Pi");
  process.exit(0);
}
const installed = rows();
const listed = sources();
const report = [];
for (const name of plugins) {
  const id = `mtgr.${name}`;
  const relative = `pi-roam/plugins/${name}`;
  const folder = join(process.cwd(), relative);
  const matches = installed.filter((row) => row.name === id);
  const owners = listed.filter((source) => source.plugins.includes(id));
  if (!matches.length && !owners.length) {
    if (!sidebar) install(folder);
    continue;
  }
  const [row] = matches;
  const [source] = owners;
  const path = source?.running?.path;
  if (path === folder) continue;
  const eligible =
    matches.length === 1 &&
    owners.length === 1 &&
    row.state === "loaded" &&
    row.switch.kind === "free" &&
    row.switch.on &&
    source.plugins.length === 1 &&
    source.listing.layer === "app" &&
    !source.listing.shadows.length &&
    source.state.kind === "ready" &&
    !source.wanted &&
    source.source === `dir:${path}` &&
    legacy(name).includes(path) &&
    !listed.some((other) => other.source === `dir:${folder}`);
  const original = eligible && snapshot(path);
  if (!pristine(original, relative)) {
    report.push(`Kept ${id}: disabled, external or modified source (${path ?? "unknown"})`);
    continue;
  }
  run("pi-roam", "plugin", "check", folder);
  const backup = join(mkdtempSync(join(share, "slopware-backup-")), id);
  cpSync(path, backup, { recursive: true });
  if (!isDeepStrictEqual(snapshot(backup), original) || !isDeepStrictEqual(snapshot(path), original))
    throw Error(`Source changed: ${path}`);
  try {
    run("pi-roam", "plugin", "remove", path);
    install(folder);
    if (
      !sources().some((s) => s.running?.path === folder && s.plugins.includes(id) && s.state.kind === "ready") ||
      !rows().some((r) => r.name === id && r.state === "loaded")
    )
      throw Error(`Failed to load ${id}`);
  } catch (error) {
    // A failed rollout can still have registered the new folder. Leave both directories intact.
    if (sources().some((s) => s.source === `dir:${folder}`)) run("pi-roam", "plugin", "remove", folder);
    if (!sources().some((s) => s.source === `dir:${path}`)) install(path);
    throw error;
  }
  report.push(`Migrated ${id} from ${path}; backup: ${backup}`);
}
if (report.length) console.warn(report.join("\n"));
writeFileSync(".git/slopware-sources.log", report.join("\n"));
