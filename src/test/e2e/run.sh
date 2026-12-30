#!/usr/bin/env bash
# Runs spike.mjs (or the check given) in its own Xvfb display (never on the desktop): :93 unless PW_DISPLAY names another
set -euo pipefail
cd "$(dirname "$0")"
D="${PW_DISPLAY:-93}"
# a server of an earlier run that is still shutting down holds the display: wait for it
for _ in $(seq 50); do [ -e "/tmp/.X$D-lock" ] || break; sleep 0.2; done
# PW_SCREEN: the screen size (CI's runners have 1024x768, Windows 1024x720: PW_SCREEN=1024x720 for a narrow window). A chain capture
# run (CAPTURE=compare or 1) and the tour video (VIDEO=1) size the window to 1600x1000, which Electron keeps a pixel under a screen of
# that size: a larger screen
SCREEN="${PW_SCREEN:-1600x1000}"
case "${CAPTURE:-}" in ''|0|off|false) ;; *) SCREEN="${PW_SCREEN:-1680x1050}" ;; esac
case "${VIDEO:-}" in ''|0) ;; *) SCREEN="${PW_SCREEN:-1680x1050}" ;; esac
Xvfb ":$D" -screen 0 "${SCREEN}x24" -nolisten tcp >/dev/null 2>&1 &
XVFB=$!
# wait for the server to be gone, or the next run finds its lock file and no display
trap 'kill $XVFB 2>/dev/null || true; wait $XVFB 2>/dev/null || true' EXIT
for _ in $(seq 50); do [ -S "/tmp/.X11-unix/X$D" ] && break; sleep 0.2; done
unset WAYLAND_DISPLAY
# run-check.mjs: the check within its time budget (budgets.json)
DISPLAY=":$D" node run-check.mjs "${1:-spike.mjs}"
