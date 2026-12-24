#!/bin/sh
# Inventory only: do not read configuration values or start the server.
set -eu
case "$#" in
  0) ;;
  2) case "$1" in --pi|--dir) ;; *) exit 2 ;; esac ;;
  *) echo "Usage: $0 [--pi NAME | --dir PATH]" >&2; exit 2 ;;
esac
pi-roam --version
pi-roam paths "$@"
