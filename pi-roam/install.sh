#!/bin/sh
# Install only the Roam configuration skill. Never merge unattended changes.
set -eu
url=https://github.com/Mt1Gr/agents-native-slopware.git
repo=$HOME/.local/share/agents-native-slopware
skill=$repo/pi-roam/skills/pi-roam-config
link=$HOME/.config/pi/skills/pi-roam-config
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
name=pi-roam-slopware-fetch
fail() { echo "$*" >&2; exit 1; }
case "$*" in
  '') ;;
  --daily-fetch) systemctl --user is-active --quiet timers.target || fail 'Requires a running systemd user manager' ;;
  *) fail 'Usage: pi-roam/install.sh [--daily-fetch]' ;;
esac
if [ -e "$link" ] || [ -L "$link" ]; then
  [ "$(readlink "$link")" = "$skill" ] || fail "Refusing to replace $link"
fi
if [ -e "$repo" ]; then
  [ -d "$repo/.git" ] && [ "$(git -C "$repo" remote get-url origin)" = "$url" ] || fail "Unexpected checkout at $repo"
  git -C "$repo" fetch origin main
else
  git clone --single-branch --branch main "$url" "$repo"
fi
[ -f "$skill/SKILL.md" ] || fail 'Missing pi-roam-config skill'
mkdir -p "$(dirname "$link")"
[ -L "$link" ] || ln -s "$skill" "$link"
echo "Linked $link to $skill"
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
