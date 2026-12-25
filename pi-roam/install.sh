#!/bin/sh
# Keep the skills-only and timer installs independent of the running Roam server.
set -eu
source=github.com/Mt1Gr/agents-native-slopware
url=https://$source.git
repo=$HOME/.local/share/agents-native-slopware
mode=${1:-skills}
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
name=pi-roam-slopware-fetch
fail() { echo "$*" >&2; exit 1; }
case "$*" in
  '') ;;
  roam|all)
    pi-roam status >/dev/null || fail 'Start the default Pi Roam server first'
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
  if [ "$mode" = roam ] || [ "$mode" = all ]; then
    [ "$(git -C "$repo" symbolic-ref HEAD)" = refs/heads/main ] &&
      [ -z "$(git -C "$repo" status --porcelain)" ] &&
      git -C "$repo" merge-base --is-ancestor HEAD FETCH_HEAD || fail "Expected a clean main fast-forward at $repo"
    previous=$(git -C "$repo" rev-parse HEAD)
    git -C "$repo" merge --ff-only --no-overwrite-ignore FETCH_HEAD
  fi
else
  git clone --single-branch --branch main "$url" "$repo"
fi
if [ "$mode" = all ]; then
  pi install "git:$source" --no-approve
  [ -d "$tui/skills" ] || fail "Missing Pi skills at $tui/skills"
  export tui
fi
if [ "$mode" = roam ] || [ "$mode" = all ]; then
  sh "$repo/pi-roam/prepare.sh" "$mode" "${previous:-}"
  shortcut=$repo/pi-roam/config/install-keybindings.mjs
  if [ -f "$shortcut" ]; then
    node "$shortcut"
  else
    echo "Skipped keyboard shortcuts: update $repo and rerun the installer" >&2
  fi
  echo 'Enable Home folder skills in Roam if disabled.'
else
  # Skills-only runs do not merge. Use the invoking checkout’s helper for older installs.
  helper=$repo/pi-roam/prepare.sh
  if [ ! -f "$helper" ]; then helper=$(dirname "$0")/prepare.sh; fi
  sh "$helper" skills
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
