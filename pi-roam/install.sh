#!/bin/sh
# Install shared skills and the Roam configuration skill. Never merge unattended changes.
set -eu
url=https://github.com/Mt1Gr/agents-native-slopware.git
repo=$HOME/.local/share/agents-native-slopware
skills=$HOME/.config/pi/skills
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
name=pi-roam-slopware-fetch
fail() { echo "$*" >&2; exit 1; }
case "$*" in
  '') ;;
  --daily-fetch) systemctl --user is-active --quiet timers.target || fail 'Requires a running systemd user manager' ;;
  *) fail 'Usage: pi-roam/install.sh [--daily-fetch]' ;;
esac
if [ -e "$repo" ]; then
  [ -d "$repo/.git" ] && [ "$(git -C "$repo" remote get-url origin)" = "$url" ] || fail "Unexpected checkout at $repo"
  git -C "$repo" fetch origin main
else
  git clone --single-branch --branch main "$url" "$repo"
fi
# Validate every destination before exposing any new skill. Never replace local skills.
link_skills() {
  for skill in "$repo/pi-roam/skills/pi-roam-config" "$repo"/skills/*; do
    [ -f "$skill/SKILL.md" ] || continue
    link=$skills/${skill##*/}
    if [ -e "$link" ] || [ -L "$link" ]; then
      [ "$(readlink "$link")" = "$skill" ] || fail "Refusing to replace $link"
    elif [ "$1" = install ]; then
      ln -s "$skill" "$link"
      echo "Linked $link to $skill"
    fi
  done
}
[ -f "$repo/pi-roam/skills/pi-roam-config/SKILL.md" ] || fail 'Missing pi-roam-config skill'
link_skills check
# Use the repository lockfile without installing the Pi TUI extension workspaces.
(cd "$repo" && npm ci --workspace skills/browsing-web/scripts --ignore-scripts --no-audit --no-fund)
mkdir -p "$skills"
link_skills install
[ "${1:-}" = --daily-fetch ] || exit 0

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
