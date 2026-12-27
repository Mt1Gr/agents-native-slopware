import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// Exercise the documented stdin entrypoint, not just prepare.sh. Redirect GitHub to
// a clean local remote; never call the user's Pi server or install dependencies here.
test("Roam and Everything installs and sidebar updates deliver the bundled shortcuts and skills", (t) => {
  const root = new URL("../../../../", import.meta.url);
  const url = "https://github.com/Mt1Gr/agents-native-slopware.git";
  const command =
    "curl -fsSL https://raw.githubusercontent.com/Mt1Gr/agents-native-slopware/main/pi-roam/install.sh | sh -s roam";
  for (const doc of ["README.md", "pi-roam/README.md"]) {
    assert.ok(readFileSync(new URL(doc, root), "utf8").split("\n").includes(command));
  }
  const temp = mkdtempSync(join(tmpdir(), "roam-paste-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const remote = join(temp, "remote");
  const home = join(temp, "home");
  mkdirSync(home);
  const env = { ...process.env, HOME: home, PATH: `${temp}:${process.env.PATH}`, PI_CODING_AGENT_DIR: "" };
  for (const file of [
    "skills/grilling",
    "pi/prompts",
    "pi-roam/prompts",
    "pi-roam/skills",
    "pi-roam/install.sh",
    "pi-roam/config",
    "pi-roam/prepare.sh",
    "pi-roam/bundle.json",
    "pi-roam/plugins/slopware-updater",
  ]) {
    cpSync(new URL(file, root), join(remote, file), { recursive: true });
  }
  for (const name of JSON.parse(readFileSync(join(remote, "pi-roam/bundle.json"))).plugins) {
    const file = `pi-roam/plugins/${name}/plugin.json`;
    cpSync(new URL(file, root), join(remote, file));
  }
  const git = (...args) => execFileSync("git", args, { cwd: remote, env });
  git("init", "-qb", "main");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "bundle",
  );
  writeFileSync(join(temp, "npm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(
    join(temp, "pi-roam"),
    `#!/bin/sh
case "$*" in
  'plugin list --json') echo '{"plugins":[]}' ;;
  'plugin sources --json') echo '{"sources":[]}' ;;
  'paths --json') printf '{"config":"%s/server"}' "$HOME" ;;
  'config --json') echo '{"files":[{"name":"keybindings.json","layers":[{"layer":"admin","state":"absent"}],"problems":[]}]}' ;;
esac\n`,
    { mode: 0o755 },
  );
  const install = (mode = "roam") =>
    execFileSync("sh", ["-s", mode], {
      cwd: home,
      input: readFileSync(join(remote, "pi-roam/install.sh")),
      stdio: "pipe",
      env: { ...env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${remote}.insteadOf`, GIT_CONFIG_VALUE_0: url },
    });
  install();
  const desktop = join(home, ".config/pi/prompts/desktop.md");
  const desktopTemplate = readFileSync(new URL("pi-roam/prompts/desktop.md", root), "utf8");
  assert.equal(readFileSync(desktop, "utf8"), desktopTemplate);
  rmSync(desktop);
  const prompt = join(home, ".config/pi/prompts/fix-cr-findings.md");
  const template = readFileSync(new URL("pi/prompts/fix-cr-findings.md", root), "utf8");
  assert.equal(readFileSync(prompt, "utf8"), template);
  rmSync(prompt);
  const defaults = JSON.parse(readFileSync(join(remote, "pi-roam/config/keybindings.json")));
  const file = join(home, "server/keybindings.json");
  assert.deepEqual(JSON.parse(readFileSync(file)), defaults);
  // pi update renamed the skill in the Everything checkout, leaving the old link dangling.
  const shared = join(home, ".agents/skills");
  const source = join(home, ".pi/agent/git/github.com/Mt1Gr/agents-native-slopware/skills");
  const renamed = join(source, "testing-with-playwright");
  mkdirSync(renamed, { recursive: true });
  writeFileSync(join(renamed, "SKILL.md"), "playwright");
  mkdirSync(shared, { recursive: true });
  symlinkSync(join(source, "browsing-web"), join(shared, "browsing-web"));
  // Existing installs may only have Ctrl+L. The sidebar consumes stdout as a plugin plan.
  writeFileSync(file, JSON.stringify({ "pi.providers.change-model": { add: ["ctrl+l"] } }));
  const plan = execFileSync("sh", ["pi-roam/prepare.sh", "update", "HEAD"], {
    cwd: join(home, ".local/share/agents-native-slopware"),
    env,
    encoding: "utf8",
    stdio: "pipe",
  });
  assert.deepEqual(JSON.parse(readFileSync(file)), defaults);
  assert.match(plan, /^(?:[a-z-]+ no\n)+$/);
  assert.equal(readlinkSync(join(shared, "testing-with-playwright")), renamed);
  assert.throws(() => readlinkSync(join(shared, "browsing-web")), { code: "ENOENT" });
  assert.equal(readFileSync(desktop, "utf8"), desktopTemplate);
  assert.equal(readFileSync(prompt, "utf8"), template);
  const skills = join(home, ".config/pi/skills");
  for (const [name, dir] of [
    ["lplan", "pi-roam/skills"],
    ["grilling", "skills"],
  ]) {
    assert.equal(readlinkSync(join(skills, name)), join(home, ".local/share/agents-native-slopware", dir, name));
    assert.ok(readFileSync(join(skills, name, "SKILL.md"), "utf8").startsWith(`---\nname: ${name}\n`));
  }
  // Recreate the prior manual setup in a second clean home.
  rmSync(home, { recursive: true });
  mkdirSync(skills, { recursive: true });
  const local = join(home, ".pi/agent/skills/lplan");
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, "SKILL.md"), "personal");
  symlinkSync(local, join(skills, "lplan"));
  mkdirSync(join(home, ".config/pi/prompts"));
  writeFileSync(prompt, "personal");
  install();
  assert.equal(readFileSync(prompt, "utf8"), "personal");
  assert.equal(readlinkSync(join(skills, "lplan")), local);
  assert.equal(readFileSync(join(skills, "lplan/SKILL.md"), "utf8"), "personal");
  assert.match(readFileSync(join(skills, "grilling/SKILL.md"), "utf8"), /name: grilling/);

  // Everything must also deliver the shortcuts without a prior Roam install.
  rmSync(home, { recursive: true });
  mkdirSync(home);
  writeFileSync(
    join(temp, "pi"),
    `#!/bin/sh
mkdir -p "$HOME/.pi/agent/git/github.com/Mt1Gr/agents-native-slopware/skills/grilling"
`,
    { mode: 0o755 },
  );
  install("all");
  assert.deepEqual(JSON.parse(readFileSync(file)), defaults);
});
