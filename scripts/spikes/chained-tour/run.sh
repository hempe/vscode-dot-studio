#!/usr/bin/env bash
# Runs the tour walk (walk.mjs) in its own Xvfb display (never the desktop). PARTS=tests,nuget,... picks sections (as lib.mjs's part()).
# Needs `npm run build:dev` first and `npm ci` in ../playwright (playwright-core).
set -uo pipefail
cd "$(dirname "$0")"
D="${WALK_DISPLAY:-86}"
for _ in $(seq 50); do [ -e "/tmp/.X$D-lock" ] || break; sleep 0.2; done
Xvfb ":$D" -screen 0 1600x1000x24 -nolisten tcp >/dev/null 2>&1 &
XVFB=$!
trap 'kill $XVFB 2>/dev/null; wait $XVFB 2>/dev/null' EXIT
for _ in $(seq 50); do [ -S "/tmp/.X11-unix/X$D" ] && break; sleep 0.2; done
unset WAYLAND_DISPLAY
DISPLAY=":$D" timeout --kill-after=20s "${WALK_TIMEOUT:-180m}" node walk.mjs
