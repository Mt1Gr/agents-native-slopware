#!/bin/sh
# Shared bundle preparation, including upgrades from earlier sidebar versions.
set -eu
mode=$1 previous=${2:-}
# Keep stdout machine-readable for the server; route tool output to stderr.
if [ "$mode" = update ]; then exec 3>&1 1>&2; fi
repo=$HOME/.local/share/agents-native-slopware
skills=$HOME/.config/pi/skills
plugin=$HOME/.local/share/mtgr.slopware-updater
updater=$repo/pi-roam/plugins/slopware-updater
fail() { echo "$*" >&2; exit 1; }
cd "$repo"
# Validate every destination before exposing any new skill. Never replace local skills.
link_skills() {
  action=$1 dest=$2
  shift 2
  for skill do
    link=$dest/${skill##*/}
    [ -f "$skill/SKILL.md" ] || continue
    if [ -e "$link" ] || [ -L "$link" ]; then
      target=$(readlink "$link" || :)
      if [ "$target" != "$skill" ]; then
        # An existing Roam link to the same skill in Pi TUI stays user-managed.
        if [ "$dest" = "$skills" ] && [ "$target" = "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/skills/${skill##*/}" ] && [ -f "$link/SKILL.md" ]; then
          echo "Keeping $link linked to $target"
          continue
        fi
        fail "Refusing to replace $link"
      fi
    elif [ "$action" = install ]; then
      ln -s "$skill" "$link"
      echo "Linked $link to $skill"
    fi
    if [ "$action" = install ] && [ "${skill##*/}" = testing-with-playwright ] &&
       [ "$(readlink "$dest/browsing-web" || :)" = "${skill%/*}/browsing-web" ]; then
      unlink "$dest/browsing-web"
    fi
  done
}
# Both collections share one Roam namespace. Catch duplicate names even on a fresh install.
roam_skills() {
  link_skills "$1" "$skills" "$repo"/skills/* "$repo"/pi-roam/skills/*
}
for shared in "$repo"/skills/*; do
  [ -f "$shared/SKILL.md" ] || continue
  [ ! -f "$repo/pi-roam/skills/${shared##*/}/SKILL.md" ] || fail "Duplicate bundled skill: ${shared##*/}"
done
roam_skills check
if [ "$mode" != skills ]; then
  # The running server checks plugin peers and may be older than the CLI.
  version=$(pi-roam status | awk '$1 == "version" { print $2; exit }')
  names=$(node --input-type=commonjs -e '
    const { plugins } = require("./pi-roam/bundle.json");
    const minor = Number(/^v?1\.(\d+)\./.exec(process.argv[1])?.[1] ?? 0);
    for (const name of plugins) {
      if (!/^[a-z][a-z0-9-]*$/.test(name) || name === "slopware-updater" ||
          require("./pi-roam/plugins/" + name + "/plugin.json").name !== "mtgr." + name)
        throw Error("Invalid bundled plugin");
      const required = ["autorename", "read-delay"].includes(name) ? 12 : ["personal-yolo", "worktrees"].includes(name) ? 11 : 0;
      if (minor < required) {
        console.error(`Skipping ${name}: requires Pi Roam 1.${required}+.`);
        continue;
      }
      console.log(name);
    }' "$version")
  bundle=$(mktemp -d "$HOME/.local/share/.slopware-updater.XXXXXXXX")
  trap 'rm -rf "$bundle"' EXIT
  mkdir "$bundle/new"
  cp "$updater"/*.ts "$updater"/*.tsx "$updater"/*.module.css "$updater/plugin.json" "$updater/package.json" "$updater/tsconfig.json" "$updater/README.md" "$bundle/new/"
  if [ -e "$plugin" ] || [ -L "$plugin" ]; then
    [ -d "$plugin" ] && [ ! -L "$plugin" ] || fail "Refusing to replace $plugin"
    if ! diff -qr --no-dereference "$bundle/new" "$plugin" >/dev/null; then
      # A retry after fast-forward sees the new HEAD as previous. As with other
      # standalone plugins, accept only an exact copy from the checkout's history.
      for rev in $(git log --format=%H HEAD -- pi-roam/plugins/slopware-updater); do
        git archive "$rev:pi-roam/plugins/slopware-updater" > "$bundle/old.tar" 2>/dev/null || continue
        mkdir "$bundle/old"
        tar -xf "$bundle/old.tar" -C "$bundle/old"
        [ -d "$plugin/test" ] || rm -rf "$bundle/old/test"
        if diff -qr --no-dereference "$bundle/old" "$plugin" >/dev/null; then break; fi
        rm -rf "$bundle/old"
      done
      [ -d "$bundle/old" ] || fail "Refusing to replace $plugin"
    fi
  fi
fi
if [ "$mode" = all ]; then
  link_skills check "$HOME/.agents/skills" "$tui"/skills/*
fi
# A skills refresh must not remove Desktop from an existing bundle.
set -- --workspace skills/testing-with-playwright/scripts
if [ "$mode" != skills ] || [ -x node_modules/.bin/agent-desktop ]; then
  set -- "$@" --workspace pi/extensions/desktop --include=optional
fi
npm ci "$@" --omit=dev --ignore-scripts --no-audit --no-fund
if [ "$mode" != skills ] && [ ! -x node_modules/.bin/agent-desktop ]; then
  echo 'Desktop unavailable: check npm optional dependencies and platform support.' >&2
fi
mkdir -p "$skills"
roam_skills install
if [ "$mode" = all ]; then
  mkdir -p "$HOME/.agents/skills"
  link_skills install "$HOME/.agents/skills" "$tui"/skills/*
elif [ "$mode" != skills ]; then
  # Only repair an earlier Everything install after Pi has updated its checkout.
  shared=$HOME/.agents/skills
  source=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/git/github.com/Mt1Gr/agents-native-slopware/skills
  if [ "$(readlink "$shared/browsing-web" || :)" = "$source/browsing-web" ] &&
     [ ! -e "$shared/testing-with-playwright" ] && [ ! -L "$shared/testing-with-playwright" ]; then
    link_skills install "$shared" "$source/testing-with-playwright"
  fi
fi
[ "$mode" != skills ] || exit 0
for prompt in "$repo/pi/prompts/fix-cr-findings.md" "$repo/pi-roam/prompts/desktop.md"; do
  link=$HOME/.config/pi/prompts/${prompt##*/}
  if [ -f "$prompt" ] && [ ! -e "$link" ] && [ ! -L "$link" ]; then
    mkdir -p "$HOME/.config/pi/prompts"
    ln -s "$prompt" "$link"
  fi
done
reload_updater=no
if [ "$mode" = update ]; then
  # An external fast-forward can leave the standalone copy behind both revisions.
  # Record the reload before replacing it. Existing servers read the first two
  # fields and remove this marker only after the entire rollout succeeds.
  pending=.git/slopware-pending
  rollout="$previous $(git rev-parse HEAD)"
  marker=$(cat "$pending" 2>/dev/null || :)
  if [ -d "$bundle/old" ] || [ ! -d "$plugin" ]; then
    reload_updater=yes
    if [ "$marker" = "$rollout" ]; then printf ' updater' >> "$pending"; fi
  elif [ "$marker" = "$rollout updater" ]; then
    reload_updater=yes
  fi
fi
if [ -d "$bundle/old" ]; then
  mv "$plugin" "$bundle/previous"
  mv "$bundle/new" "$plugin" || { mv "$bundle/previous" "$plugin"; exit 1; }
  [ "$mode" = update ] || echo 'Review pending edits in Pi Roam → Plugins and choose Apply once to reload the upgraded sidebar updater.'
elif [ ! -d "$plugin" ]; then
  mv "$bundle/new" "$plugin"
fi
node pi-roam/config/install-plugins.mjs "$mode" "$PPID" $names
if [ "$mode" = update ]; then
  for name in $names slopware-updater; do
    changed=no
    git diff --quiet "$previous" HEAD -- "pi-roam/plugins/$name" || changed=yes
    if [ "$name" = slopware-updater ] && [ "$reload_updater" = yes ]; then changed=yes; fi
    printf '%s %s\n' "$name" "$changed" >&3
  done
else
  pi-roam plugin install "$plugin" --yes
  if [ -n "$previous" ] && ! git diff --quiet "$previous" HEAD -- pi-roam/plugins; then
    echo 'Review pending plugin edits before choosing Apply in Plugins. Apply includes unrelated edits.'
  fi
fi
shortcut=$repo/pi-roam/config/install-keybindings.mjs
if [ -f "$shortcut" ]; then
  node "$shortcut" "$previous"
else
  echo "Skipped keyboard shortcuts: update $repo and rerun the installer" >&2
fi
