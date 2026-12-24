#!/usr/bin/env bash
# Captures the screenshots and GIFs of the README and docs (docs/images/*.png, *.gif): VS Code runs with this extension in a
# virtual display (Xvfb), in a throwaway profile, on a copy of the sample solution, and xdotool steers it.
# Rerun after UI or theme changes.
#
#   scripts/screenshots/capture.sh ["Theme Name"]     e.g. "Default Light Modern"; default "Default Dark Modern"
#
# Needs: Xvfb and xdotool (Arch: pacman -S xorg-server-xvfb xdotool), ImageMagick, the .NET SDK, code-oss or
# code, a built extension (npm run build:dev) and network access (NuGet). The solution is sample/ (Contoso), copied
# to a temporary folder.
# Environment: CODE (default code-oss),
# CSHARP_EXT (C# extension folder, default the newest muhammad-sammy.csharp or ms-dotnettools.csharp),
# SCENES (space-separated scene names to capture, default all), KEEP=1 keeps the work folder,
# SCENE_BUDGET (minutes for every scene, or "name=minutes ..."; default budgets.json), PACE=fixed (the GIFs with the fixed
# pauses of before 1.6, see pacing.sh).
#
# Each scene has a time budget (budgets.json: about three times its run, which the log prints after it as "(name: N s of
# B min)"; "default" for the others). Over it the scene gets a screenshot (<traces>/<name>-budget.png) and its last steps
# printed, is killed with what it started, the window goes back to the sample, and the next scene runs; a scene whose
# command fails is skipped the same way. At the end the failed scenes are listed with the SCENES= to take only them again
# (scenes.sh; every scene is written `if wants <name>; then (` ... `) & scene_wait <name>; fi`, a subshell of its own).
set -euo pipefail

THEME="${1:-Default Dark Modern}"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=scenes.sh
source "$REPO/scripts/screenshots/scenes.sh"
# shellcheck source=pacing.sh
source "$REPO/scripts/screenshots/pacing.sh"
OUT="$REPO/docs/images"
SITE_OUT="$REPO/site/assets/images"
CODE="${CODE:-code-oss}"
CSHARP_EXT="${CSHARP_EXT:-$(ls -d "$HOME"/.vscode-oss/extensions/muhammad-sammy.csharp-* "$HOME"/.vscode/extensions/ms-dotnettools.csharp-* 2>/dev/null | tail -1 || true)}"
SCENES="${SCENES:-gif-dev-cert}"
GIF_FPS=8
GIF_WIDTH=960
DISPLAY_NUMBER="${DISPLAY_NUMBER:-97}"
WIDTH=1600
HEIGHT=1000

WORK="$(mktemp -d "${TMPDIR:-/tmp}/shinobi-shots-XXXX")"
export DISPLAY=":$DISPLAY_NUMBER"
XVFB_PID=""
CODE_PID=""
cleanup() {
    [ -n "$FFMPEG_PID" ] && kill "$FFMPEG_PID" 2>/dev/null || true
    [ -n "$CODE_PID" ] && kill "$CODE_PID" 2>/dev/null || true
    [ -n "$XVFB_PID" ] && kill "$XVFB_PID" 2>/dev/null || true
    # VS Code's helper processes can still write to the profile for a moment
    if [ -z "${KEEP:-}" ]; then sleep 3; rm -rf -- "$WORK" 2>/dev/null || { sleep 5; rm -rf -- "$WORK"; }; else echo "Work folder kept: $WORK"; fi
}
trap cleanup EXIT

# --- helpers -------------------------------------------------------------------------------------------------

# After each input: `step` (pacing.sh) waits for the screen to settle and 0.2 s while a GIF is recorded, else the fixed time;
# `hold` is a pause for the viewer (a dialog to read), always its full time
key() { xdotool key --clearmodifiers "$@"; step 0.5; }
type_text() { xdotool type --delay 30 "$1"; step 0.5; }
click() { xdotool mousemove "$1" "$2" click "${3:-1}"; step 0.8; }
pause() { step "${1:-1}"; }
# Runs a command from the command palette
command() { key ctrl+shift+p; pause 0.8; type_text "$1"; pause 1; key Return; pause "${2:-2}"; }
# Saves the screen as docs/images/<name>.png, cropped to WxH+X+Y; by default the whole screen, title bar (menus) included
# (SHOT_DIR: another folder than docs/images, the website's images for the site-* scenes)
shot() {
    local dir="${SHOT_DIR:-$OUT}"
    import -window root "$WORK/$1.png"
    magick "$WORK/$1.png" -crop "${2:-${WIDTH}x${HEIGHT}+0+0}" +repage "$dir/$1.png"
    echo "  $dir/$1.png ($(du -k "$dir/$1.png" | cut -f1) KB)"
}
# Screen recording for the GIFs: record_start before the steps, record_stop <name> after; the whole screen,
# the result is docs/images/<name>.gif (palette per file, so the colours stay close to the screen).
# record_pause leaves a long wait out (a restore, a download): record_start goes on with the next part, record_stop
# joins the parts
FFMPEG_PID=""
REC_PARTS=0
record_start() {
    REC_PARTS=$(( REC_PARTS + 1 ))
    ffmpeg -loglevel error -y -f x11grab -framerate 15 -video_size "${WIDTH}x${HEIGHT}" -i "$DISPLAY" \
        -c:v libx264 -preset ultrafast -crf 18 -pix_fmt yuv420p "$WORK/rec-$REC_PARTS.mp4" &
    FFMPEG_PID=$!
    sleep 1
}
record_pause() { kill -INT "$FFMPEG_PID"; wait "$FFMPEG_PID" 2>/dev/null || true; FFMPEG_PID=""; }
record_stop() {
    record_pause
    local i; : > "$WORK/rec.txt"
    for (( i = 1; i <= REC_PARTS; i++ )); do echo "file '$WORK/rec-$i.mp4'" >> "$WORK/rec.txt"; done
    ffmpeg -loglevel error -y -f concat -safe 0 -i "$WORK/rec.txt" -c copy "$WORK/rec.mp4"
    rm -f "$WORK"/rec-*.mp4 "$WORK/rec.txt"; REC_PARTS=0
    # record_stop <name> [WxH+X+Y [width]]: with a crop box the GIF is that part of the screen at full size (the website's
    # zoomed crops), or scaled to the width given after it (a docs GIF of part of the screen); else the whole screen
    # scaled to GIF_WIDTH
    local dir="${SHOT_DIR:-$OUT}" size="scale=$GIF_WIDTH:-1:flags=lanczos"
    if [ -n "${2:-}" ]; then
        local w h x y; IFS='x+' read -r w h x y <<< "$2"; size="crop=$w:$h:$x:$y"
        [ -z "${3:-}" ] || size="$size,scale=$3:-1:flags=lanczos"
    fi
    ffmpeg -loglevel error -y -i "$WORK/rec.mp4" \
        -vf "fps=$GIF_FPS,$size,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" \
        "$dir/$1.gif"
    echo "  $dir/$1.gif ($(du -k "$dir/$1.gif" | cut -f1) KB)"
}
wants() { [[ " $SCENES " == *" $1 "* ]]; }

# Tree navigation with the Solution Explorer's own keys: the first click focuses the tree, typing jumps to a node
# (type-to-find), Right expands it
# The y of the first tree row: below the view title, the Solution Explorer's own title row (since 1.5 the side bar also has
# Endpoints Explorer, so each view gets one) and its toolbar row (109 before; a click 26 px lower hit the second row,
# Solution Items, and expanded it in the shots)
TREE_TOP=131
tree_focus() { key ctrl+alt+l; pause 1; click 140 "$TREE_TOP"; }
tree_open() { for name in "$@"; do type_text "$name"; pause 1.2; key Right; pause 1.5; done; }
tree_select() { pause 1.2; type_text "$1"; pause 1.2; }
# After Collapse All and opening the solution and src, rows are 20.6 px apart from TREE_TOP: the solution, Solution Items,
# src, then src's projects in order.
project_y() {
    local dir="$1" index
    index="$(ls "$SOLUTION/$dir" | sort -f | grep -n -x "$2" | cut -d: -f1)"
    echo $(( TREE_TOP + (3 + index - 1) * 206 / 10 ))
}
# Builds and test runs reopen the panel (at times later in a scene); scenes without it hide it before the shot.
# panel_shown: the panel's title row is on the screen (its tab names at the left and its action icons at the right are not
# one colour). The command palette's "View: Hide Panel" ran "View: Toggle Panel Visibility" (the first match), which
# opened the panel where none was: close_panel uses the panel's own close button, and only when the panel is there
panel_shown() {
    import -window root "$WORK/panel.png"
    [ "$(magick "$WORK/panel.png" -crop 50x20+1540+686 +repage -format %k info:)" -gt 2 ] &&
        [ "$(magick "$WORK/panel.png" -crop 70x16+488+688 +repage -format %k info:)" -gt 2 ]
}
close_panel() { if panel_shown; then close_panel_button; fi; }
# The panel's close button (the X at the right of its title row); the mouse leaves it again (its tooltip would show)
close_panel_button() { click 1577 696; xdotool mousemove 1000 900; pause 0.5; }
# Every scene starts from the collapsed tree, with no editors and no panel
# A debug session left by an earlier scene shows its toolbar in every later one
reset() { key shift+F5; command "Collapse All" 2; command "View: Close All Editors" 1; close_panel; }
# With DEBUG_SHOTS=<folder>, a screenshot of the whole screen at that step (to find positions when writing a scene)
# Puts the C# files of the work copy back as they are in sample/ (a refactoring scene changed some of them, in several
# projects), and deletes the ones it added
restore_sources() {
    local sample="$REPO/scripts/screenshots/sample" f
    while read -r f; do cmp -s "$sample/$f" "$SOLUTION/$f" || { cp "$sample/$f" "$SOLUTION/$f"; echo "  (put back: $f)"; }; done \
        < <(cd "$sample" && find src tests -name '*.cs' -not -path '*/obj/*' -not -path '*/bin/*')
    while read -r f; do [ -e "$sample/$f" ] || { rm -f "$SOLUTION/$f"; echo "  (deleted: $f)"; }; done \
        < <(cd "$SOLUTION" && find src tests -name '*.cs' -not -path '*/obj/*' -not -path '*/bin/*')
}
# The start of every scene: a question an earlier scene left open is cancelled (Escape), every editor is closed without
# saving (ctrl+alt+shift+F12, the profile's key for "Revert and Close Editor" on each editor, see keybindings.json),
# no terminal is left, and the C# files are as in sample/ again. A scene that went wrong (a menu entry moved, a refactoring that applied
# something else) used to leave an unsaved file and its "Do you want to save" question in every later scene
scene_start() {
    echo "Scene: $1"
    scene_trace "$1"
    key Escape; key Escape
    key ctrl+alt+shift+F12; pause 1
    command "Notifications: Clear All Notifications" 1
    # A terminal an earlier scene left (a dotnet pack, a publish) would show in this scene's panel
    command "Terminal: Kill All Terminals" 1
    restore_sources
}
# The refactoring scenes need the extension's refactorings in the language server. When a project reload makes the server
# forget them and two Ctrl+. requests register them again at the same time, the extension gives up on them for the rest of
# the window ("cannot use the refactorings" in its log; Ctrl+. then shows only the server's own entries, and a scene's
# Down/Return applies one of those). refactor_ready reloads the window when that happened since the last check (the count is
# kept in a file: each scene is a subshell of its own)
refactor_ready() {
    local n seen; n="$(find "$WORK/profile/logs" -path '*shinobi*' -name '*.log' -exec cat {} + 2>/dev/null | grep -c 'cannot use the refactorings' || true)"
    seen="$(cat "$WORK/refactor-lost" 2>/dev/null || echo 0)"
    if [ "$n" -gt "$seen" ]; then
        echo "$n" > "$WORK/refactor-lost"
        echo "  (the window lost the refactorings: Developer: Reload Window)"
        command "Developer: Reload Window" 30
        key ctrl+alt+l; pause 2
    fi
}
# scenes.sh's hooks: the screenshot of a scene over its budget, and after a scene that was killed or failed the window back on
# the sample (the scene may have opened another folder, left a question, a menu or a terminal open) for the next scene
scene_screenshot() { import -window root "$1"; }
scene_done() { WINDOW="$(xdotool search --onlyvisible --class code | tail -1)"; }
scene_recover() {
    echo "  (after $1: the window back to the sample)"
    key Escape; key Escape
    command "Terminal: Kill All Terminals" 2
    open_folder "$SOLUTION"
}
debug_shot() { [ -z "${DEBUG_SHOTS:-}" ] || { mkdir -p "$DEBUG_SHOTS"; import -window root "$DEBUG_SHOTS/$1.png"; }; }
# Opens another folder in the window (a fixture), or the sample again: open_folder <dir>
open_folder() {
    "${NO_DESKTOP[@]}" "$CODE" --password-store=basic --user-data-dir="$WORK/profile" --extensions-dir="$WORK/extensions" --reuse-window "$1" >>"$WORK/code.log" 2>&1
    pause 15
    # (the window again: placed, sized and focused as at the start)
    WINDOW="$(xdotool search --onlyvisible --class code | tail -1)"
    xdotool windowmove "$WINDOW" 0 0 windowsize "$WINDOW" "$WIDTH" "$HEIGHT"
    xdotool windowfocus "$WINDOW"; pause 1
}

# --- a HOME of the run: the user's dotnet and NuGet state stay out of reach ----------------------------------------
# As the checks (src/test/e2e/lib/home.mjs) and Jest (scripts/ci/jestHome.js): HOME and DOTNET_CLI_HOME become a folder of the run, so
# the user's NuGet.Config (feed credentials), global tools, user secrets and template cache are neither read nor changed (a scene
# that installs a tool, efcpt or dotnet-svcutil, installs it here); the package cache is the tests' shared one, never the user's.
# The real home is read once, above and here, for the installed extensions (the C# extension and the .NET runtime one)
REAL_HOME="$HOME"
TEST_NUGET="${SHINOBI_TEST_NUGET:-/var/tmp/shinobi-test-nuget}"
mkdir -p "$WORK/home" "$TEST_NUGET/packages" "$TEST_NUGET/http-cache"
while read -r name; do unset "$name"; done < <(env | cut -d= -f1 | grep -E '^(NUGET_|VSS_NUGET_|XDG_(CONFIG|DATA|CACHE)_HOME$)' || true)
export HOME="$WORK/home" DOTNET_CLI_HOME="$WORK/home" NUGET_PACKAGES="$TEST_NUGET/packages" NUGET_HTTP_CACHE_PATH="$TEST_NUGET/http-cache"
PATH="$(tr ':' '\n' <<< "$PATH" | grep -v -x -F "$REAL_HOME/.dotnet/tools" | paste -s -d: -)"
export PATH DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1

# --- the sample: a copy of sample/ (Contoso), built ----------------------------------------------------------------

echo "Preparing the sample in $WORK"
cp -r "$REPO/scripts/screenshots/sample" "$WORK/Contoso"
SOLUTION="$WORK/Contoso"
(cd "$SOLUTION" && dotnet build Contoso.slnx -p:EmitCompilerGeneratedFiles=true -v q -nologo >/dev/null)
# Recompile in VS Code, so the warnings come from its build (Error List, tree markers)
touch "$SOLUTION/src/Shop.Core/Orders/Order.cs" "$SOLUTION/src/Shop.Core/Pricing/PriceCalculator.cs"
# The sample's tool manifest (dotnet-ef): restored, so no scene shows the "Restore Tools" message of a fresh clone
(cd "$SOLUTION" && dotnet tool restore >/dev/null)

# VS Code runs without the session D-Bus and with its own password store: a file chooser or a keyring prompt would
# otherwise come from the desktop's portal, on the user's real screen, not in Xvfb. The file dialogs are VS Code's own
# (files.simpleDialog.enable: in the page, answered by typing the path), and so are the message boxes (window.dialogStyle)
NO_DESKTOP=(env -u DBUS_SESSION_BUS_ADDRESS DBUS_SESSION_BUS_ADDRESS=disabled:)

# --- a throwaway profile ---------------------------------------------------------------------------------------

mkdir -p "$WORK/profile/User" "$WORK/extensions" "$OUT" "$SITE_OUT"
[ -n "$CSHARP_EXT" ] && ln -s "$CSHARP_EXT" "$WORK/extensions/"
RUNTIME_EXT="$(ls -d "$REAL_HOME"/.vscode-oss/extensions/ms-dotnettools.vscode-dotnet-runtime-* "$REAL_HOME"/.vscode/extensions/ms-dotnettools.vscode-dotnet-runtime-* 2>/dev/null | tail -1 || true)"
[ -n "$RUNTIME_EXT" ] && ln -s "$RUNTIME_EXT" "$WORK/extensions/"
cat > "$WORK/profile/User/settings.json" <<EOF
{
  "workbench.colorTheme": "$THEME",
  "workbench.startupEditor": "none",
  "security.workspace.trust.enabled": false,
  "telemetry.telemetryLevel": "off",
  "update.mode": "none",
  "extensions.autoCheckUpdates": false,
  "extensions.autoUpdate": false,
  "workbench.tips.enabled": false,
  "git.enabled": false,
  "editor.minimap.enabled": false,
  "editor.cursorBlinking": "solid",
  "terminal.integrated.cursorBlinking": false,
  "chat.disableAIFeatures": true,
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "window.restoreWindows": "none",
  "window.title": "\${rootName}",
  "testing.automaticallyOpenTestResults": "neverOpen",
  "dotnet.server.useOmnisharp": false,
  "files.simpleDialog.enable": true,
  "window.dialogStyle": "custom"
}
EOF
# The key of scene_start: Revert and Close Editor often enough for every editor a scene opens, then Close All Editors
cat > "$WORK/profile/User/keybindings.json" <<EOF
[
  {
    "key": "ctrl+alt+shift+f12",
    "command": "runCommands",
    "args": { "commands": [$(for _ in $(seq 12); do printf '"workbench.action.revertAndCloseActiveEditor", '; done)"workbench.action.closeAllEditors"] }
  }
]
EOF
# --- VS Code in a virtual display ------------------------------------------------------------------------------

# The extension is installed from a .vsix, so the window is not an Extension Development Host (its title bar would say so)
echo "Packaging and installing the extension"
(cd "$REPO" && npx --no-install vsce package --no-dependencies --skip-license -o "$WORK/shinobi.vsix" >"$WORK/vsce.log" 2>&1) || { cat "$WORK/vsce.log"; exit 1; }
"${NO_DESKTOP[@]}" "$CODE" --password-store=basic --user-data-dir="$WORK/profile" --extensions-dir="$WORK/extensions" --install-extension "$WORK/shinobi.vsix" >"$WORK/install.log" 2>&1 || { cat "$WORK/install.log"; exit 1; }

echo "Starting VS Code ($THEME)"
Xvfb "$DISPLAY" -screen 0 "${WIDTH}x${HEIGHT}x24" -nolisten tcp >/dev/null 2>&1 &
XVFB_PID=$!
pause 2
# Webviews stay blank with GPU compositing in Xvfb. dotnet watch (the hot reload scene) opens no browser
"${NO_DESKTOP[@]}" DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER=1 "$CODE" --password-store=basic --disable-gpu --user-data-dir="$WORK/profile" --extensions-dir="$WORK/extensions" \
    --disable-workspace-trust --new-window "$SOLUTION" >"$WORK/code.log" 2>&1 &
CODE_PID=$!
pause 20
WINDOW="$(xdotool search --onlyvisible --class code | tail -1)"
# No window manager: size the window by hand
xdotool windowmove "$WINDOW" 0 0 windowsize "$WINDOW" "$WIDTH" "$HEIGHT"
pause 1
xdotool windowfocus "$WINDOW"
# A wider side bar for the tree
key ctrl+alt+l
pause 3
xdotool mousemove 347 500 mousedown 1 mousemove 420 500 mousemove 470 500 mouseup 1
pause 1
key ctrl+shift+b
pause 15

# --- scenes ----------------------------------------------------------------------------------------------------

if wants gif-dev-cert; then (
    scene_start gif-dev-cert
    reset
    # Starts the startup project with its https launch profile; the notification only shows while the machine's HTTPS development
    # certificate is not trusted (nothing in this scene trusts it). launch.json of the work copy is put back afterwards
    cp "$SOLUTION/.vscode/launch.json" "$WORK/launch.json.orig"
    sed -i 's/"launchSettingsProfile": "http"/"launchSettingsProfile": "https"/' "$SOLUTION/.vscode/launch.json"
    sleep 3
    record_start
    pause 1
    command "Start Without Debugging" 1
    pause 9
    record_stop dev-cert
    key shift+F5; pause 2
    cp "$WORK/launch.json.orig" "$SOLUTION/.vscode/launch.json"
    sleep 3
    command "View: Close All Editors" 1
) & scene_wait gif-dev-cert; fi

echo "Done: $OUT"
scene_summary
