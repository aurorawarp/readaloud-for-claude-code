#!/bin/sh
# Read Aloud hook launcher for macOS and Linux: `run.sh <kind>`, the hook's event on stdin.
# Runs plugin.mjs on Read Aloud's private, checksum-verified Node; with none yet, it starts the
# one-time download in the background (`run.sh --bootstrap`) and exits. On Windows (Git Bash) it
# steps aside: run.ps1 does the work there, so every event is handled exactly once.
os=${READALOUD_TEST_OS:-$(uname -s 2>/dev/null)}
case "$os" in MINGW*|MSYS*|CYGWIN*) exit 0 ;; esac
[ -n "$CLAUDE_PLUGIN_DATA" ] && [ -f "$CLAUDE_PLUGIN_DATA/uninstalled" ] && exit 0

root=${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}
base=${READALOUD_HOME:-$HOME/.claude/readaloud}
# uninstalled (the plugin uninstall also deletes the stop marker above): a chat still open does nothing
reg="$(dirname "$base")/plugins/installed_plugins.json"
[ -f "$reg" ] && ! grep -q '"readaloud@readaloud"' "$reg" && exit 0
dist=${READALOUD_NODE_DIST:-https://nodejs.org/dist}
manifest="$root/bin/node-manifest.txt"
version=$(sed -n 's/^version //p' "$manifest")

case "$os" in Darwin) plat=darwin ;; Linux) plat=linux ;; *) plat=unsupported ;; esac
case "$(uname -m 2>/dev/null)" in x86_64|amd64) arch=x64 ;; arm64|aarch64) arch=arm64 ;; *) arch=unsupported ;; esac
[ "$plat" = linux ] && ldd --version 2>&1 | grep -qi musl && plat=musl
target="$plat-$arch"
file=$(awk -v t="$target" '$1 == t { print $2 }' "$manifest")
hash=$(awk -v t="$target" '$1 == t { print $3 }' "$manifest")
dir="$base/node/$version"
node="$dir/bin/node"

log() { mkdir -p "$base" && printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >>"$base/log.txt"; }
verified() { [ -n "$hash" ] && [ -x "$node" ] && [ "$(cat "$dir/.verified" 2>/dev/null)" = "$hash" ]; }
fail() { printf '%s\n' "$1" >"$base/node-failed"; log "setup: could not get Node.js ($1): $2. Retrying in 10 minutes."; }
# the lock is a folder holding the owner's PID: held for its first minute (the PID may not be written
# yet), then while that process runs, and never past 30 minutes
lock_held() {
  [ -d "$base/node.lock" ] || return 1
  [ -z "$(find "$base/node.lock" -maxdepth 0 -mmin +1 2>/dev/null)" ] && return 0
  pid=$(cat "$base/node.lock/pid" 2>/dev/null)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && [ -z "$(find "$base/node.lock" -maxdepth 0 -mmin +30 2>/dev/null)" ]
}
# a stale lock is cleared by one process at a time, re-checked under a gate, so a second one can
# never delete the lock the first has just taken
lock_free() {
  lock_held && return 1
  [ -d "$base/node.lock" ] || return 0
  g="$base/node.lock.takeover"
  [ -n "$(find "$g" -maxdepth 0 -mmin +1 2>/dev/null)" ] && rmdir "$g" 2>/dev/null # left by a crash
  mkdir "$g" 2>/dev/null || return 1
  lock_held || rm -rf "$base/node.lock"
  rmdir "$g"
  ! lock_held
}

# a chat still running the plugin from before an update uses the newer verified Node it installed
vgt() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -1)" = "$1" ]; }
newer() {
  best=; top=$version
  for d in "$base"/node/v*; do
    v=${d##*/}
    [ -x "$d/bin/node" ] && [ -s "$d/.verified" ] && vgt "$v" "$top" && { best="$d/bin/node"; top=$v; }
  done
  [ -n "$best" ]
}

bootstrap() {
  mkdir -p "$base/node"
  lock_free && mkdir "$base/node.lock" 2>/dev/null || exit 0
  echo $$ >"$base/node.lock/pid"
  tmp="$base/node/.tmp-$$"
  trap 'rm -rf "$tmp" "$base/node.lock"' EXIT
  verified && exit 0 # another bootstrap finished first
  if [ -z "$file" ]; then fail unsupported "no Node.js build for $target; install Node.js 24 and run install.mjs (see the README)"; exit 0; fi
  log "setup: getting Node.js $version for Read Aloud (about 30-50 MB, once)"
  mkdir -p "$tmp"
  if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 2 -o "$tmp/$file" "$dist/$version/$file"
  elif command -v wget >/dev/null 2>&1; then wget -q -O "$tmp/$file" "$dist/$version/$file"
  else fail network "neither curl nor wget is installed; install curl"; exit 0; fi
  [ $? -eq 0 ] || { fail network "could not download $dist/$version/$file"; exit 0; }
  if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$tmp/$file" | cut -d' ' -f1); else got=$(shasum -a 256 "$tmp/$file" | cut -d' ' -f1); fi
  [ "$got" = "$hash" ] || { fail checksum "the download does not match nodejs.org's SHA-256; it was deleted"; exit 0; }
  case "$file" in *.tar.xz) x=J ;; *) x=z ;; esac
  tar -x${x}f "$tmp/$file" -C "$tmp" || { fail extract "could not unpack $file (is xz installed? is the disk full?)"; exit 0; }
  rm -rf "$dir" && mv "$tmp/${file%%.tar.*}" "$dir" || { fail disk "could not move Node.js into place"; exit 0; }
  printf '%s' "$hash" >"$dir/.verified"
  rm -f "$base/node-failed"
  log "setup: Node.js $version ready"
  rm -rf "$tmp" "$base/node.lock"
  exec "$node" "$root/plugin.mjs" --do-setup </dev/null
}

[ "$1" = --bootstrap ] && bootstrap

if [ -n "$READALOUD_TEST_NODE" ]; then node=$READALOUD_TEST_NODE
elif ! verified && newer; then node=$best
elif ! verified; then
  # no verified private Node yet: fetch it in the background, unless one is coming or failed lately
  [ -n "$(find "$base/node-failed" -mmin -10 2>/dev/null)" ] && exit 0
  lock_free || exit 0
  mkdir -p "$base"
  nohup sh "$root/bin/run.sh" --bootstrap </dev/null >>"$base/setup-output.txt" 2>&1 &
  exit 0
fi
exec "$node" "$root/plugin.mjs" "$1"
