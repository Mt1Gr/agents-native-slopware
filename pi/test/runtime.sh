#!/usr/bin/env bash
set -euo pipefail

version=$(node -p 'require("./pi/package.json").devDependencies["@earendil-works/pi-coding-agent"]')
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [[ "$PI_RUNTIME" == bun ]]; then
  curl -fsSL --retry 3 "https://github.com/earendil-works/pi/releases/download/v$version/pi-linux-x64.tar.gz" -o "$tmp/pi.tar.gz"
  echo "993e539ef8b49a0b90e6ea2bf343521af1f340917e4bbeef66c30b71711a0966  $tmp/pi.tar.gz" | sha256sum -c -
  tar xzf "$tmp/pi.tar.gz" -C "$tmp"
  export PATH="$tmp/pi:$PATH" PI_TEST_EXECUTABLE="$tmp/pi/pi"
  test "$(command -v pi)" -ef "$PI_TEST_EXECUTABLE"
  actual=$(BUN_JSC_dumpOptions=2 pi --version 2>"$tmp/jsc-options")
  grep -Ex '[[:space:]]*useJIT=true' "$tmp/jsc-options"
else
  export PATH="$PWD/node_modules/.bin:$PATH" NODE_COMPILE_CACHE="$tmp/compile-cache"
  PI_TEST_EXECUTABLE=$(node -p process.execPath)
  export PI_TEST_EXECUTABLE
  actual=$(pi --version)
fi
file -L "$(command -v pi)"
test "$actual" = "$version"
export PI_TEST_VERSION="$version"
node pi/test/ci.mjs
