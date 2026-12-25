#!/bin/sh
# Keep the skills-only and timer installs independent of the running Roam server.
set -eu
source=github.com/Mt1Gr/agents-native-slopware
url=https://$source.git
repo=$HOME/.local/share/agents-native-slopware
skills=$HOME/.config/pi/skills
mode=${1:-skills}
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
name=pi-roam-slopware-fetch
fail() { echo "$*" >&2; exit 1; }
case "$*" in
  '') ;;
  roam|all)
    pi-roam status >/dev/null || fail 'Start the default Pi Roam server first'
    plugin=$HOME/.local/share/mtgr.slopware-updater
    updater=$repo/pi-roam/plugins/slopware-updater
    if [ "$1" = all ]; then
      command -v pi >/dev/null || fail 'Install Pi TUI first'
      tui=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/git/$source
    fi ;;
  --daily-fetch) systemctl --user is-active --quiet timers.target || fail 'Requires a running systemd user manager' ;;
  *) fail 'Usage: pi-roam/install.sh [roam|all|--daily-fetch]' ;;
esac
if [ -e "$repo" ]; then
  [ -d "$repo/.git" ] && [ "$(git -C "$repo" remote get-url origin)" = "$url" ] || fail "Unexpected checkout at $repo"
  git -C "$repo" fetch origin main
else
  git clone --single-branch --branch main "$url" "$repo"
fi
# Validate every destination before exposing any new skill. Never replace local skills.
link_skills() {
  action=$1 dest=$2
  shift 2
  for skill do
    link=$dest/${skill##*/}
    [ -f "$skill/SKILL.md" ] || continue
    if [ -e "$link" ] || [ -L "$link" ]; then
      [ "$(readlink "$link")" = "$skill" ] || fail "Refusing to replace $link"
    elif [ "$action" = install ]; then
      ln -s "$skill" "$link"
      echo "Linked $link to $skill"
    fi
  done
}
[ -f "$repo/pi-roam/skills/pi-roam-config/SKILL.md" ] || fail 'Missing pi-roam-config skill'
link_skills check "$skills" "$repo"/pi-roam/skills/* "$repo"/skills/*
if [ "$mode" = roam ] || [ "$mode" = all ]; then
  # The updater must not replace its own running code when it merges a checkout.
  [ -f "$updater/plugin.json" ] || fail "Update $repo before installing the updater"
  bundle=$(mktemp -d "$HOME/.local/share/.slopware-updater.XXXXXXXX")
  trap 'rm -rf "$bundle"' EXIT
  cp "$updater"/*.ts "$updater"/*.tsx "$updater/plugin.json" "$updater/package.json" "$updater/README.md" "$bundle/"
  if [ -e "$plugin" ] || [ -L "$plugin" ]; then
    # Earlier installs copied the whole directory, including test/.
    [ ! -L "$plugin" ] && { diff -qr "$bundle" "$plugin" >/dev/null || diff -qr "$updater" "$plugin"; } || fail "Refusing to replace $plugin"
  fi
fi
if [ "$mode" = all ]; then
  pi install "git:$source" --no-approve
  # Pi also scans ~/.agents/skills and deduplicates links to the same files.
  [ -d "$tui/skills" ] || fail "Missing Pi skills at $tui/skills"
  link_skills check "$HOME/.agents/skills" "$tui"/skills/*
fi
# Use the repository lockfile without installing the Pi TUI extension workspaces.
(cd "$repo" && npm ci --workspace skills/browsing-web/scripts --omit=dev --ignore-scripts --no-audit --no-fund)
mkdir -p "$skills"
link_skills install "$skills" "$repo"/pi-roam/skills/* "$repo"/skills/*
if [ "$mode" = all ]; then
  mkdir -p "$HOME/.agents/skills"
  link_skills install "$HOME/.agents/skills" "$tui"/skills/*
fi
if [ "$mode" = roam ] || [ "$mode" = all ]; then
  [ -d "$plugin" ] || mv "$bundle" "$plugin"
  pi-roam plugin install "$plugin" --yes
  shortcut=$repo/pi-roam/config/install-keybindings.mjs
  if [ -f "$shortcut" ]; then
    node "$shortcut"
  else
    echo "Skipped keyboard shortcuts: update $repo and rerun the installer" >&2
  fi
  echo 'Enable Home folder skills in Roam if disabled.'
fi
[ "$mode" = --daily-fetch ] || exit 0

mkdir -p "$units"
# Keep scheduled commands local, not in the fetched checkout.
write_unit() {
  file=$units/$name.$1
  if [ -e "$file" ] || [ -L "$file" ]; then
    cmp -s - "$file" || fail "Refusing to replace $file"
  else
    (set -C; cat > "$file")
  fi
}
write_unit service <<'UNIT'
[Unit]
Description=Fetch available Pi Roam additions without applying them

[Service]
Type=oneshot
WorkingDirectory=%h/.local/share/agents-native-slopware
Environment=GIT_TERMINAL_PROMPT=0
ExecStart=git fetch origin main
UNIT
write_unit timer <<'UNIT'
[Unit]
Description=Check for Pi Roam additions daily

[Timer]
OnCalendar=daily
Persistent=true
RandomizedDelaySec=15min

[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now "$name.timer"
