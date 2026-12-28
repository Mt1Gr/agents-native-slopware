import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("both installers and the sidebar updater cover every Roam plugin", () => {
  const root = new URL("../../../", import.meta.url);
  const { plugins } = JSON.parse(readFileSync(new URL("bundle.json", root)));
  const manifests = globSync("plugins/*/plugin.json", { cwd: root });
  // prepare.sh always adds the updater last from its separate copy.
  const bundled = [...plugins, "slopware-updater"].map((name) => join("plugins", name, "plugin.json"));
  assert.deepEqual(bundled.sort(), manifests.sort());
});

// Only a disposable clone, with fake npm and Pi commands. Never touch the live installation.
test("bundle install, changed and new plugins, skill links and pristine updater migration", (t) => {
  const home = mkdtempSync(join(tmpdir(), "roam-bundle-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, ".local/share/agents-native-slopware");
  const updater = join(home, ".local/share/mtgr.slopware-updater");
  const env = { ...process.env, HOME: home, PATH: `${home}:${process.env.PATH}` };
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const git = (...args) =>
    run(
      "git",
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ).trim();
  const write = (file, data) => writeFileSync(join(cwd, file), data);
  const skills = join(home, ".config/pi/skills");
  const skill = (dir, body) => {
    mkdirSync(join(cwd, dir), { recursive: true });
    write(join(dir, "SKILL.md"), body);
  };
  const linked = (dir, body) => {
    const link = join(skills, dir.split("/").at(-1));
    assert.equal(readlinkSync(link), join(cwd, dir));
    assert.equal(readFileSync(join(link, "SKILL.md"), "utf8"), body);
  };
  const original = ["skills/shared", "pi-roam/skills/pi-roam-config"];
  const added = ["skills/new", "pi-roam/skills/new-roam"];
  for (const dir of original) skill(dir, "before");
  writeFileSync(join(home, "npm"), '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
  writeFileSync(
    join(home, "pi-roam"),
    `#!/bin/sh
case "$*" in
  'plugin list --json') echo '{"plugins":[]}' ;;
  'plugin sources --json') echo '{"sources":[]}' ;;
  status) echo "running"; echo "  version         $ROAM_VERSION" ;;
  *) echo "$@" ;;
esac\n`,
    { mode: 0o755 },
  );
  const source = new URL("../../../", import.meta.url);
  for (const file of ["prepare.sh", "config/install-plugins.mjs", "bundle.json", "plugins/slopware-updater"]) {
    cpSync(new URL(file, source), join(cwd, "pi-roam", file), { recursive: true });
  }
  const { plugins } = JSON.parse(readFileSync(new URL("bundle.json", source)));
  for (const name of plugins) {
    cpSync(new URL(`plugins/${name}/plugin.json`, source), join(cwd, `pi-roam/plugins/${name}/plugin.json`));
  }
  git("init", "-qb", "main");
  git("add", ".");
  git("commit", "-qm", "base");
  const previous = git("rev-parse", "HEAD");
  skill("pi-roam/skills/shared", "duplicate");
  assert.throws(() => run("sh", "pi-roam/prepare.sh", "skills"), /Duplicate bundled skill/);
  assert.ok(!existsSync(skills));
  rmSync(join(cwd, "pi-roam/skills/shared"), { recursive: true });
  env.tui = join(home, "tui");
  mkdirSync(join(env.tui, "skills"), { recursive: true });
  for (const version of ["1.10.0", "1.11.0", "1.12.0"]) {
    env.ROAM_VERSION = version;
    for (const mode of ["roam", "all"]) {
      const initial = run("sh", "pi-roam/prepare.sh", mode);
      for (const name of plugins) {
        const installed = ["autorename", "read-delay"].includes(name)
          ? version === "1.12.0"
          : version !== "1.10.0" || !["personal-yolo", "worktrees"].includes(name);
        assert.equal(initial.includes(`plugins/${name} --yes`), installed, `${mode} ${version}: ${name}`);
      }
      assert.ok(initial.includes(`${updater} --yes`));
      for (const file of globSync("*.module.css", { cwd: join(cwd, "pi-roam/plugins/slopware-updater") })) {
        assert.ok(existsSync(join(updater, file)), `Missing updater stylesheet: ${file}`);
      }
    }
  }
  write("pi-roam/plugins/skill-picker/web.tsx", "new");
  write("pi-roam/plugins/slopware-updater/README.md", "changed");
  for (const dir of original) linked(dir, "before");
  for (const dir of [...original, ...added]) skill(dir, "after");
  mkdirSync(join(cwd, "pi-roam/plugins/example"));
  write("pi-roam/plugins/example/plugin.json", '{"name":"mtgr.example"}');
  write("pi-roam/bundle.json", JSON.stringify({ plugins: [...plugins, "example"] }));
  git("add", ".");
  git("commit", "-qm", "new");
  const update = () => run("sh", "pi-roam/prepare.sh", "update", previous);
  const conflict = join(skills, "new-roam");
  mkdirSync(conflict);
  writeFileSync(join(conflict, "SKILL.md"), "mine");
  assert.throws(update, /Refusing to replace/);
  assert.equal(readFileSync(join(conflict, "SKILL.md"), "utf8"), "mine");
  assert.ok(!existsSync(join(skills, "new")));
  rmSync(conflict, { recursive: true });
  const plan = update();
  for (const name of plugins) assert.ok(plan.split("\n").some((line) => line.startsWith(`${name} `)));
  assert.match(plan, /skill-picker yes\n/);
  assert.match(plan, /hover-archive no\n/);
  assert.match(plan, /example yes\nslopware-updater yes\n$/);
  for (const dir of [...original, ...added]) linked(dir, "after");
  assert.equal(readFileSync(join(updater, "README.md"), "utf8"), "changed");
  env.ROAM_VERSION = "1.10.0";
  const beforeDelay = plan.replace("read-delay no\n", "").replace("autorename no\n", "");
  assert.equal(update(), beforeDelay.replace("personal-yolo no\n", "").replace("worktrees no\n", ""));
  env.ROAM_VERSION = "1.11.0";
  assert.equal(update(), beforeDelay);
  // A retry after fast-forward sees the new HEAD, not the installed updater's revision.
  const installed = git("rev-parse", "HEAD");
  write("pi-roam/plugins/slopware-updater/README.md", "next");
  git("commit", "-qam", "next updater");
  writeFileSync(join(home, "npm"), "#!/bin/sh\nexit 42\n");
  assert.throws(() => run("sh", "pi-roam/prepare.sh", "roam", installed), { status: 42 });
  const readme = join(updater, "README.md");
  assert.equal(readFileSync(readme, "utf8"), "changed");
  writeFileSync(join(home, "npm"), "#!/bin/sh\nexit 0\n");
  const retry = () => run("sh", "pi-roam/prepare.sh", "roam", git("rev-parse", "HEAD"));
  writeFileSync(readme, "local edit");
  assert.throws(retry, /Refusing to replace/);
  assert.equal(readFileSync(readme, "utf8"), "local edit");
  writeFileSync(readme, "changed");
  retry();
  assert.equal(readFileSync(readme, "utf8"), "next");
  // A standalone picker predates web.tsx. Simulate Roam refusing the first replacement.
  const legacy = join(home, ".local/share/mtgr.skill-picker");
  const picker = join(cwd, "pi-roam/plugins/skill-picker");
  cpSync(join(picker, "plugin.json"), join(legacy, "plugin.json"));
  const registered = join(home, "registered");
  writeFileSync(registered, legacy);
  writeFileSync(
    join(home, "pi-roam"),
    `#!/bin/sh
path=$(cat "$HOME/registered")
case "$2" in
  list) echo '{"plugins":[{"name":"mtgr.skill-picker","state":"loaded","switch":{"kind":"free","on":true}}]}' ;;
  sources) printf '{"sources":[{"source":"dir:%s","plugins":["mtgr.skill-picker"],"running":{"path":"%s"},"state":{"kind":"ready"},"listing":{"layer":"app","shadows":[]}}]}' "$path" "$path" ;;
  remove) test "$3" = "$path" || exit 1; > "$HOME/registered" ;;
  install) if [ "$3" = "$PWD/pi-roam/plugins/skill-picker" ] && [ -e "$HOME/refuse" ]; then exit 1; fi
    printf %s "$3" > "$HOME/registered" ;;
esac\n`,
  );
  const migrate = () => run("node", "pi-roam/config/install-plugins.mjs", "roam", "", "skill-picker");
  writeFileSync(join(legacy, "extra"), "mine");
  migrate();
  assert.equal(readFileSync(registered, "utf8"), legacy);
  rmSync(join(legacy, "extra"));
  writeFileSync(join(home, "refuse"), "");
  assert.throws(migrate);
  assert.equal(readFileSync(registered, "utf8"), legacy);
  rmSync(join(home, "refuse"));
  migrate();
  assert.equal(readFileSync(registered, "utf8"), picker);
  const backups = () => globSync(".local/share/slopware-backup-*/mtgr.skill-picker/plugin.json", { cwd: home });
  assert.equal(backups().length, 2);
  assert.deepEqual(readFileSync(join(home, backups()[0])), readFileSync(join(legacy, "plugin.json")));
  migrate();
  assert.equal(backups().length, 2);
  writeFileSync(join(updater, "README.md"), "personal");
  assert.throws(update, /Refusing to replace/);
  assert.equal(readFileSync(join(updater, "README.md"), "utf8"), "personal");
});
