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
# pauses of before 1.6, see pacing.sh), WATCH_DOTNET (a dotnet folder for the hot reload scene's dotnet watch: a source-built
# SDK 11.0.101 crashes net10.0 apps under it, #132; Microsoft's SDK unpacked does not).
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
SCENES="${SCENES:-solution-explorer dependencies context-menu error-list tests nuget new-project publish project-properties gif-navigate gif-nuget gif-new-project gif-configuration-manager gif-startup-projects gif-attach-to-process gif-dev-cert gif-hot-reload gif-code-cleanup gif-sync-namespaces gif-show-all-files gif-drag-and-drop gif-central-packages gif-grpc gif-change-signature gif-unload-reload explorer-location startup-project add-new-item-solution build-events options gif-nuget-in-project-files gif-convert-cpm gif-entity-framework entity-framework-add-migration entity-framework-update-database entity-framework-6 gif-extract-class gif-extract-superclass gif-extract-interface gif-pull-members-up gif-move-type-to-namespace gif-extract-partial gif-push-members-down gif-use-base-type gif-convert-abstract-class solution-filter any-project-types gif-fsharp-order gif-code-coverage temporary-solution resx-editor http-files dotnet-tools scaffolding publish-container nuget-block-updates inline-values configuration-manager-project-platforms publish-azure openapi nuget-local-folder file-properties exception-settings service-reference-config error-list-status-bar scaffolding-more ef-reverse-engineer}"
GIF_FPS=8
GIF_WIDTH=960
DISPLAY_NUMBER="${DISPLAY_NUMBER:-97}"
WIDTH=1600
HEIGHT=1000

WORK="$(mktemp -d "${TMPDIR:-/tmp}/shinobi-shots-XXXX")"
export DISPLAY=":$DISPLAY_NUMBER"
XVFB_PID=""
CODE_PID=""
APP_PID=""
# Stops the sample web app of the attach scene (it runs in its own process group, apphost child included)
stop_app() { [ -n "$APP_PID" ] && { kill -- "-$APP_PID" 2>/dev/null || true; APP_PID=""; }; return 0; }
FIREFOX_PID=""
FAKE_AZURE_PID=""
cleanup() {
    stop_app
    [ -n "$FIREFOX_PID" ] && kill "$FIREFOX_PID" 2>/dev/null || true
    [ -n "$FFMPEG_PID" ] && kill "$FFMPEG_PID" 2>/dev/null || true
    [ -n "$FAKE_AZURE_PID" ] && kill "$FAKE_AZURE_PID" 2>/dev/null || true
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
double_click() { xdotool mousemove "$1" "$2" click --repeat 2 --delay 80 1; step 0.8; }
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
# The y of the tree row with the given index (0 = the solution): about 20.3 px apart from TREE_TOP (project rows are a
# pixel taller than file rows, so far down the list this is a few pixels off, still inside the row)
row_y() { echo $(( TREE_TOP + $1 * 203 / 10 )); }
# HTML5 drag & drop with the mouse: press, move in small steps (Chromium only starts a drag after moves between press
# and release; xdotool's events do start it), rest on the target (the highlight; a collapsed folder expands after
# 0.7 s), release. drag x1 y1 x2 y2 [rest]. Chromium draws the dragged row under the pointer and, with no compositor,
# opaque: grabbed at the row's left edge (x 70) and dropped further right, it does not cover the target's name
drag() {
    xdotool mousemove "$1" "$2" mousedown 1; sleep 0.3
    local i; for i in 1 2 3 4 5 6 7 8; do xdotool mousemove $(( $1 + ($3 - $1) * i / 8 )) $(( $2 + ($4 - $2) * i / 8 )); sleep 0.1; done
    sleep "${5:-1}"; xdotool mouseup 1; step 1
}
# Opens Shop.Web's context menu and clicks an entry by its offset below the click (from context-menu.png; since 1.5's Add
# submenu the menu fits below the row, so the offsets are from the row: an entry added to the project menu moves the ones
# below it). Entries are 24 px apart, a separator adds 11: Edit Project File 18, Unload Project 42, Add 77, Cut 112,
# Set Launch Profile... 171, Debug 219, Manage NuGet Packages... 254, Entity Framework 313, Publish... 503.
# A submenu's first entry is level with its parent entry.
# After Collapse All and opening the solution and src, rows are 20.6 px apart from TREE_TOP: the solution, Solution Items,
# src, then src's projects in order.
project_y() {
    local dir="$1" index
    index="$(ls "$SOLUTION/$dir" | sort -f | grep -n -x "$2" | cut -d: -f1)"
    echo $(( TREE_TOP + (3 + index - 1) * 206 / 10 ))
}
shop_web_y() { project_y src Shop.Web; }
shop_web_menu() {
    local y; y="$(shop_web_y)"
    tree_focus; tree_open Contoso src; click 165 "$y" 3; pause 1.5; click 280 $(( y + $1 ))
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
# A modal dialog of VS Code: with window.dialogStyle custom it is drawn in the window, in the middle, with the focus on its
# default button (the last, at the right). center_dialog only gives it a moment to appear (it was a window of its own,
# moved to the middle); click_dialog_button <n> [count] presses the n-th of its two (or count) buttons, left to right,
# with Shift+Tab from the default button and Enter
center_dialog() { pause 0.5; }
click_dialog_button() {
    local i; for (( i = $1; i < ${2:-2}; i++ )); do key shift+Tab; pause 0.3; done
    key Return
}
# Every scene starts from the collapsed tree, with no editors and no panel
# A debug session left by an earlier scene shows its toolbar in every later one
reset() { key shift+F5; command "Collapse All" 2; command "View: Close All Editors" 1; close_panel; }
# Gives the tree the keyboard focus without toggling a row (a click on a row opens or closes it): the empty space below
# the rows. After a modal dialog the keys no longer reach the tree until it is clicked
tree_click_empty() { click 250 800; }
# With DEBUG_SHOTS=<folder>, a screenshot of the whole screen at that step (to find positions when writing a scene)
# A file a scene changes, which may not exist: keep_copy <file> <copy> before, put_back <file> <copy> after (no copy: the file is deleted)
keep_copy() { if [ -e "$1" ]; then cp "$1" "$2"; else rm -f "$2"; fi; }
put_back() { if [ -e "$2" ]; then cp "$2" "$1"; else rm -f "$1"; fi; }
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
# An editor is open: the tab bar of the editor area is not empty (with no editor it is a single colour). wait_editor <scene>
# [seconds] waits for one; without, the scene says so and leaves its image as it was (a shot of the empty editor area is no image)
editor_open() {
    import -window root "$WORK/check.png"
    [ "$(magick "$WORK/check.png" -crop 1100x30+480+38 +repage -format %k info:)" -gt 1 ]
}
wait_editor() {
    local i; for (( i = 0; i < ${2:-20}; i++ )); do editor_open && return 0; sleep 1; done
    echo "  WARNING: $1: no editor opened, image not taken"; return 1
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
# As the checks (src/test/e2e/lib.mjs) and Jest (scripts/ci/jestHome.js): HOME and DOTNET_CLI_HOME become a folder of the run, so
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

# The Azure App Service scene publishes to a local stand-in for Azure Resource Manager and the apps' Kudu (as check-publish.mjs
# does: SHINOBI_AZURE_ARM_URL, SHINOBI_AZURE_KUDU_URL) with invented subscriptions and apps, signed in through a stand-in `az`
# first in PATH; a stand-in xdg-open keeps the site from opening a browser. Set before VS Code starts, which passes them on
if wants publish-azure; then  # (not a scene: VS Code gets these from its start)
    mkdir -p "$WORK/fake-bin"
    cat > "$WORK/fake-azure.mjs" <<'JS'
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
const PROD = 'b3f6a1c2-4d5e-4f60-9a7b-1c2d3e4f5a6b', DEV = 'e7c1d2b3-8a9f-4e10-b2c3-d4e5f6a7b8c9';
const site = (sub, group, name, kind) => ({
    id: `/subscriptions/${sub}/resourceGroups/${group}/providers/Microsoft.Web/sites/${name}`, name, kind, location: 'West Europe',
    properties: { resourceGroup: group, defaultHostName: `${name}.azurewebsites.net`, hostNameSslStates: [
        { name: `${name}.azurewebsites.net`, hostType: 'Standard' }, { name: `${name}.scm.azurewebsites.net`, hostType: 'Repository' }] },
});
const sites = {
    [PROD]: [site(PROD, 'contoso-shop-rg', 'contoso-shop', 'app,linux'), site(PROD, 'contoso-shop-rg', 'contoso-shop-staging', 'app,linux'),
        site(PROD, 'contoso-shop-rg', 'contoso-shop-jobs', 'functionapp,linux'), site(PROD, 'contoso-tools-rg', 'contoso-status', 'app,linux'),
        site(PROD, 'contoso-legacy-rg', 'contoso-intranet', 'app')],
    [DEV]: [site(DEV, 'contoso-dev-rg', 'contoso-shop-dev', 'app,linux')],
};
let polls = 0;
const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/arm/subscriptions') return json(200, { value: [
        { subscriptionId: PROD, displayName: 'Contoso Production', state: 'Enabled', tenantId: 't' },
        { subscriptionId: DEV, displayName: 'Contoso Sandbox', state: 'Enabled', tenantId: 't' }] });
    const list = /^\/arm\/subscriptions\/([^/]+)\/providers\/Microsoft\.Web\/sites$/.exec(url.pathname);
    if (list) return json(200, { value: sites[list[1]] ?? [] });
    const found = Object.values(sites).flat().find(s => url.pathname === `/arm${s.id}`);
    if (found) return json(200, found);
    const deploy = /^\/kudu\/([^/]+)\/api\/zipdeploy$/.exec(url.pathname);
    if (deploy && req.method === 'POST') {
        req.resume();
        req.on('end', () => { polls = 0; json(202, {}, { Location: `http://127.0.0.1:${server.address().port}/kudu/${deploy[1]}/api/deployments/latest` }); });
        return;
    }
    if (/^\/kudu\/[^/]+\/api\/deployments\/latest$/.test(url.pathname)) {
        if (++polls < 3) return json(202, { complete: false, status: 1, progress: 'Extracting the zip' });
        writeFileSync(process.argv[3], 'deployed\n');
        return json(200, { complete: true, status: 4, status_text: '' });
    }
    json(404, { error: { code: 'NotFound', message: `no ${url.pathname}` } });
});
server.listen(0, '127.0.0.1', () => writeFileSync(process.argv[2], `http://127.0.0.1:${server.address().port}`));
JS
    node "$WORK/fake-azure.mjs" "$WORK/fake-azure.url" "$WORK/fake-azure.deployed" &
    FAKE_AZURE_PID=$!
    for _ in $(seq 50); do [ -s "$WORK/fake-azure.url" ] && break; sleep 0.2; done
    SHINOBI_AZURE_ARM_URL="$(cat "$WORK/fake-azure.url")/arm"
    SHINOBI_AZURE_KUDU_URL="$(cat "$WORK/fake-azure.url")/kudu/{host}"
    # az account get-access-token: a token whose upn names the (invented) account
    AZ_TOKEN="eyJhbGciOiJub25lIn0.$(printf '{"upn":"alex.morgan@contoso.com"}' | base64 -w0 | tr '+/' '-_' | tr -d '=').sig"
    cat > "$WORK/fake-bin/az" <<EOF
#!/bin/sh
echo '{"accessToken":"$AZ_TOKEN","subscription":"b3f6a1c2-4d5e-4f60-9a7b-1c2d3e4f5a6b","tenant":"t","tokenType":"Bearer"}'
EOF
    cat > "$WORK/fake-bin/xdg-open" <<EOF
#!/bin/sh
echo "\$@" >> "$WORK/opened-urls.log"
EOF
    chmod +x "$WORK/fake-bin/az" "$WORK/fake-bin/xdg-open"
    export SHINOBI_AZURE_ARM_URL SHINOBI_AZURE_KUDU_URL PATH="$WORK/fake-bin:$PATH" BROWSER="$WORK/fake-bin/xdg-open"
fi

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

if wants solution-explorer; then (
    scene_start solution-explorer
    reset
    tree_focus
    tree_open Contoso src Shop.Core Orders
    tree_select Shop.Web; key Right; pause 1.5
    tree_select Pages; key Right; pause 1.5
    tree_select Index.cshtml; key Right; pause 1
    key ctrl+p; type_text "Order.cs"; pause 1.5; key Return; pause 3
    # (the solution's tooltip from the focusing click goes once the mouse leaves)
    xdotool mousemove 1000 900; pause 1.5
    shot solution-explorer
) & scene_wait solution-explorer; fi

if wants dependencies; then (
    scene_start dependencies
    reset
    tree_focus
    tree_open Contoso src Shop.Core Dependencies Analyzers
    tree_select Shop.Generators; key Right; pause 2
    tree_select Shop.Generators.B; key Right; pause 2
    tree_select Product.Describe; key Return; pause 3
    tree_focus
    tree_open Contoso src Shop.Web Dependencies Packages Microsoft.EntityFrameworkCore.Sqlite
    tree_select Microsoft.EntityFrameworkCore.Sqlite.Core; key Right; pause 2
    close_panel
    xdotool mousemove 1000 900; pause 1
    shot dependencies
) & scene_wait dependencies; fi

if wants context-menu; then (
    scene_start context-menu
    reset
    tree_focus
    tree_open Contoso src
    click 165 "$(shop_web_y)" 3
    pause 1.5
    # The pointer on Add (77 px below the row, see shop_web_menu): Visual Studio's Add submenu opens beside the menu
    xdotool mousemove 230 $(( $(shop_web_y) + 77 )); pause 2
    shot context-menu
    key Escape; key Escape
) & scene_wait context-menu; fi

if wants error-list; then (
    scene_start error-list
    reset
    key ctrl+p; type_text "PriceCalculator.cs"; pause 1.5; key Return; pause 3
    command "Show Error List" 3
    shot error-list
) & scene_wait error-list; fi

if wants tests; then (
    scene_start tests
    reset
    command "Testing: Focus on Test Explorer View" 3
    command "Test: Run All Tests" 90
    command "Test Results: Focus on Test Results View" 2
    key ctrl+p; type_text "OrderTests.cs"; pause 1.5; key Return; pause 4
    shot tests
) & scene_wait tests; fi

if wants nuget; then (
    scene_start nuget
    reset
    # Manage NuGet Packages...
    shop_web_menu 254
    if wait_editor nuget; then
        pause 15
        close_panel
        shot nuget
    fi
) & scene_wait nuget; fi

if wants new-project; then (
    scene_start new-project
    reset
    command "Create New Project..." 20
    # Step 1: search, select a template (its description shows on the right)
    click 700 138; type_text "Razor Pages"; pause 1.5
    click 600 175; pause 1
    close_panel
    shot new-project
    # Step 2: double-clicking the template opens "Configure your new project"
    double_click 600 175; pause 2
    shot new-project-configure
    command "View: Close All Editors" 1
) & scene_wait new-project; fi

if wants publish; then (
    scene_start publish
    reset
    # Publish...
    shop_web_menu 503
    if wait_editor publish; then
        pause 5
        close_panel
        shot publish
    fi
) & scene_wait publish; fi

if wants project-properties; then (
    scene_start project-properties
    # A Directory.Build.props above the projects gives the Build page a value that comes from it (LangVersion, Inherited);
    # Nullable is set in Shop.Web.csproj (Set here). Removed afterwards: the other scenes don't know it
    cat > "$SOLUTION/Directory.Build.props" <<'XML'
<Project>
  <PropertyGroup>
    <LangVersion>latest</LangVersion>
  </PropertyGroup>
</Project>
XML
    reset
    tree_focus
    tree_open Contoso src
    # Properties (Alt+Enter) on the selected project, then the Build page (the second page in the list on the left)
    tree_select Shop.Web; key alt+Return; pause 6
    close_panel
    click 520 162; pause 3
    shot project-properties
    command "View: Close All Editors" 1
    rm -f "$SOLUTION/Directory.Build.props"
) & scene_wait project-properties; fi

if wants gif-navigate; then (
    scene_start gif-navigate
    reset
    tree_focus
    # (the solution's tooltip from the focusing click goes once the mouse leaves)
    xdotool mousemove 1000 900; pause 2
    record_start
    tree_open Contoso src Shop.Web Pages
    tree_select Index.cshtml; key Right; pause 1.5
    tree_select Index.cshtml.cs; key Return; pause 3
    record_stop solution-explorer
) & scene_wait gif-navigate; fi

if wants gif-nuget; then (
    scene_start gif-nuget
    reset
    record_start
    shop_web_menu 254
    pause 10
    close_panel
    record_stop nuget
) & scene_wait gif-nuget; fi

if wants gif-new-project; then (
    scene_start gif-new-project
    reset
    command "Create New Project..." 20
    close_panel; pause 2
    record_start
    click 700 138; type_text "Razor Pages"; pause 1.5
    click 600 175; pause 1.5
    double_click 600 175; pause 3
    record_stop new-project
    command "View: Close All Editors" 1
) & scene_wait gif-new-project; fi

if wants gif-configuration-manager; then (
    scene_start gif-configuration-manager
    reset
    # The scene edits the solution file (x64, Build off) and, with "Create new project platforms" (ticked, as in Visual Studio),
    # the project files (<Platforms>); the other scenes get them back as they were
    cp "$SOLUTION/Contoso.slnx" "$WORK/Contoso.slnx.orig"
    (cd "$SOLUTION" && find src tests -name '*.csproj' -not -path '*/obj/*' | tar -cf "$WORK/csproj.tar" -T -)
    record_start
    command "Configuration Manager..." 4
    # Edit Platforms..., add x64 (the platform dropdown appears), then switch Build off for Shop.Worker. Add is at the end of the
    # row, after "Create new project platforms" (1.7)
    click 720 178; pause 1.5
    debug_shot configuration-manager-platforms
    click 610 274; type_text "x64"; pause 1; click 1214 274; pause 2
    debug_shot configuration-manager-table
    # Shop.Worker's Build check box: the sixth project row (Shop.Api, Shop.Core, Shop.Generators, Shop.Storefront, Shop.Web, Shop.Worker)
    click 1479 596; pause 2
    record_stop configuration-manager
    cp "$WORK/Contoso.slnx.orig" "$SOLUTION/Contoso.slnx"
    (cd "$SOLUTION" && tar -xf "$WORK/csproj.tar")
    command "View: Close All Editors" 1
) & scene_wait gif-configuration-manager; fi

if wants gif-startup-projects; then (
    scene_start gif-startup-projects
    reset
    # The scene writes a profile (the user file), launch.json and tasks.json of the work copy; the other scenes get them back as they were
    cp "$SOLUTION/.vscode/launch.json" "$WORK/launch.json.orig"
    cp "$SOLUTION/.vscode/tasks.json" "$WORK/tasks.json.orig"
    # Opened before the recording starts: the tab takes a moment to load
    command "Configure Startup Projects..." 4
    record_start
    # Multiple startup projects, then Start for Shop.Web and Shop.Worker (the fifth and sixth project rows, 34 px apart; Start
    # is the second entry of the Action list, 44 px below it), Apply (positions from the tab's layout)
    click 502 195; pause 1.5
    debug_shot startup-projects-table
    click 965 538; pause 1; click 900 582; pause 1
    click 965 572; pause 1; click 900 616; pause 1
    debug_shot startup-projects-set
    click 1547 727; pause 3
    # What F5 starts now: the profile is in the picker
    command "Select Startup Profile..." 2
    pause 1; key Escape; pause 1
    record_stop startup-projects
    # Without the profile file the extension falls back to the single project (and rewrites launch.json), then the originals are put back
    rm -f "$SOLUTION"/Contoso.slnLaunch "$SOLUTION"/Contoso.slnLaunch.user
    sleep 3
    cp "$WORK/launch.json.orig" "$SOLUTION/.vscode/launch.json"
    cp "$WORK/tasks.json.orig" "$SOLUTION/.vscode/tasks.json"
    command "View: Close All Editors" 1
) & scene_wait gif-startup-projects; fi

if wants gif-attach-to-process; then (
    scene_start gif-attach-to-process
    reset
    # The sample web app runs without the debugger, in its own process group so that stop_app ends dotnet run and the app
    setsid dotnet run --no-build --project "$SOLUTION/src/Shop.Web" --urls http://localhost:5181 >"$WORK/app.log" 2>&1 &
    APP_PID=$!
    # Until the app listens (a fixed wait was not enough at times: the list then said "No running .NET process")
    for _ in $(seq 1 40); do curl -s -o /dev/null http://localhost:5181 && break; sleep 1; done
    pause 2
    record_start
    pause 1
    key ctrl+shift+p; pause 0.8; type_text "Attach to Process"; pause 1.5; key Return; pause 3
    # filtering by the port, then by the project
    type_text "5181"; pause 2
    key ctrl+a; type_text "Shop.Web"; pause 2
    key Escape; pause 1
    record_stop attach-to-process
    stop_app
    command "View: Close All Editors" 1
) & scene_wait gif-attach-to-process; fi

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

if wants gif-hot-reload; then (
    scene_start gif-hot-reload
    reset
    # Edits Index.cshtml of the work copy (put back afterwards); dotnet watch runs in the "Shop.Web (watch)" terminal
    cp "$SOLUTION/src/Shop.Web/Pages/Index.cshtml" "$WORK/Index.cshtml.orig"
    # A source-built SDK 11.0.101 (Arch's) crashes every net10.0 app under dotnet watch (#132: its hot reload agent needs
    # System.Runtime 11), and Arch's SDK 10 cannot build the web project (NETSDK1226, no ASP.NET Core pack data). WATCH_DOTNET: the
    # folder of another dotnet (Microsoft's SDK, unpacked) for this scene's terminal, through the workspace's terminal environment
    keep_copy "$SOLUTION/.vscode/settings.json" "$WORK/settings.json.orig"
    if [ -n "${WATCH_DOTNET:-}" ]; then
        printf '{\n  "terminal.integrated.env.linux": { "PATH": "%s:${env:PATH}", "DOTNET_ROOT": "%s" }\n}\n' "$WATCH_DOTNET" "$WATCH_DOTNET" > "$SOLUTION/.vscode/settings.json"
        sleep 2
    fi
    key ctrl+p; type_text "Index.cshtml"; pause 1.5; key Return; pause 2
    tree_focus; tree_open Contoso src
    record_start
    pause 1
    # Debug is 219 px below the project row (see shop_web_menu); Start with dotnet watch (Hot Reload) is the third entry of its submenu
    click 165 "$(shop_web_y)" 3; pause 1.5
    click 280 $(( $(shop_web_y) + 219 )); pause 1.5
    # (the mouse leaves the side bar's edge, which would stay highlighted)
    click 470 $(( $(shop_web_y) + 267 )); xdotool mousemove 1000 400; pause 14
    # The edit in the editor (a line of text after line 9, short enough to stay in view; the heading on line 8 comes from
    # Labels.resx), saved: the terminal reports the hot reload. Escape closes the word suggestions
    click 900 300; key ctrl+g; type_text "9"; key Return; key End; key Return
    type_text "Fresh fruit every day."; key Escape; key ctrl+s; pause 8
    debug_shot hot-reload-end
    record_stop hot-reload
    # Closing the terminal stops dotnet watch and the app
    command "Terminal: Kill the Active Terminal Instance" 5
    cp "$WORK/Index.cshtml.orig" "$SOLUTION/src/Shop.Web/Pages/Index.cshtml"
    put_back "$SOLUTION/.vscode/settings.json" "$WORK/settings.json.orig"
    for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "[d]otnet-watch[.]dll|$SOLUTION/src/Shop[.]Web/bin" >/dev/null || break; sleep 1; done
    if pgrep -af "[d]otnet-watch[.]dll|$SOLUTION/src/Shop[.]Web/bin"; then echo "  dotnet watch is still running"; else echo "  dotnet watch stopped"; fi
    command "View: Close All Editors" 1
) & scene_wait gif-hot-reload; fi

if wants gif-code-cleanup; then (
    scene_start gif-code-cleanup
    reset
    # A messy file in the work copy only (removed again: the other scenes don't know it)
    cat > "$SOLUTION/src/Shop.Core/Pricing/Rounding.cs" <<'CS'
using System;
using System.Text;
using System.Linq;
namespace Shop.Core.Pricing;
public static class Rounding
{
        public static decimal ToCents(decimal price)
        {
              if (price < 0) { return 0; }
          return Math.Round( price , 2 );
        }
   public static string Label(decimal price)
   {
         return $"{ToCents(price)} EUR";
   }
}
CS
    sleep 2
    key ctrl+p; type_text "Rounding.cs"; pause 1.5; key Return; pause 2
    tree_focus; tree_open Contoso src
    record_start
    pause 2
    click 165 "$(project_y src Shop.Core)" 3; pause 1.5
    debug_shot code-cleanup-menu
    # Code Cleanup is 526 px below the project row (from the menu of a class library, 1.7: under Entity Framework and Pack; one
    # row above Sync Namespaces)
    click 280 $(( $(project_y src Shop.Core) + 526 )); pause 12
    record_stop code-cleanup
    rm -f "$SOLUTION/src/Shop.Core/Pricing/Rounding.cs"
    command "View: Close All Editors" 1
) & scene_wait gif-code-cleanup; fi

if wants gif-sync-namespaces; then (
    scene_start gif-sync-namespaces
    reset
    # Files with wrong namespaces and an .editorconfig that makes IDE0130 report, in the work copy only (removed
    # again: the other scenes don't know them). The language server needs a moment to load the solution
    cat > "$SOLUTION/.editorconfig" <<'EC'
[*.cs]
dotnet_diagnostic.IDE0130.severity = warning
dotnet_style_namespace_match_folder = true
EC
    cat > "$SOLUTION/src/Shop.Core/Orders/Shipment.cs" <<'CS'
namespace Shop.Core.Legacy;

public record Shipment(string Carrier, decimal Cost);
CS
    cat > "$SOLUTION/src/Shop.Core/Pricing/ShippingCost.cs" <<'CS'
using Shop.Core.Legacy;

namespace Shop.Core.Pricing;

public static class ShippingCost
{
    public static decimal Of(Shipment shipment) => shipment.Cost;
}
CS
    sleep 2
    key ctrl+p; type_text "Shipment.cs"; pause 1.5; key Return; pause 25
    # (the panel of an earlier build, which the command in reset does not always close)
    close_panel
    tree_focus; tree_open Contoso src
    # (the solution's tooltip from the focusing click goes once the mouse leaves)
    xdotool mousemove 1000 600; pause 2
    record_start
    pause 2
    click 165 "$(project_y src Shop.Core)" 3; pause 1.5
    debug_shot sync-namespaces-menu
    # Sync Namespaces is 550 px below the project row, under Code Cleanup (at 480, 1.6's place, 1.7's menu has Pack)
    click 280 $(( $(project_y src Shop.Core) + 550 )); pause 0.3
    # The confirmation, drawn in the window: Sync, the second of two buttons (Cancel, Sync)
    center_dialog; pause 2.5
    debug_shot sync-namespaces-dialog
    click_dialog_button 2; pause 15
    record_stop sync-namespaces
    rm -f "$SOLUTION/.editorconfig" "$SOLUTION/src/Shop.Core/Orders/Shipment.cs" "$SOLUTION/src/Shop.Core/Pricing/ShippingCost.cs"
    command "File: Save All" 1
    command "View: Close All Editors" 1
) & scene_wait gif-sync-namespaces; fi

if wants gif-show-all-files; then (
    scene_start gif-show-all-files
    # A file the project removes (Legacy/Old.cs, <Compile Remove>), in the work copy only: the file is deleted and the
    # project file put back afterwards, the other scenes don't know them
    cp "$SOLUTION/src/Shop.Core/Shop.Core.csproj" "$WORK/Shop.Core.csproj.orig"
    mkdir -p "$SOLUTION/src/Shop.Core/Legacy"
    printf 'namespace Shop.Core.Legacy;\n\npublic static class Old\n{\n}\n' > "$SOLUTION/src/Shop.Core/Legacy/Old.cs"
    sed -i 's|^</Project>|  <ItemGroup>\n    <Compile Remove="Legacy\\Old.cs" />\n  </ItemGroup>\n\n</Project>|' "$SOLUTION/src/Shop.Core/Shop.Core.csproj"
    sleep 5
    reset
    tree_focus; tree_open Contoso src Shop.Core
    record_start
    pause 2
    # The toolbar's Show All Files button (the fifth icon; the sixth, 386, is Preview Selected Items): Legacy, bin and obj appear greyed out
    click 359 103; pause 2
    # Legacy is the fourth row below the project (Dependencies, bin, Catalog, Legacy), Old.cs the fifth once it is open
    row_y=$(( $(project_y src Shop.Core) + 80 ))
    click 200 "$row_y"; key Right; pause 1.5
    row_y=$(( row_y + 20 ))
    click 200 "$row_y"; pause 1
    # Include In Project is 137 px below the click (from the menu)
    click 200 "$row_y" 3; pause 1.5
    click 280 $(( row_y + 137 )); pause 3
    # Show All Files off again (bin and obj go, Old.cs is now one row higher), then Exclude From Project in the same slot
    click 359 103; pause 2
    row_y=$(( row_y - 20 ))
    click 200 "$row_y" 3; pause 1.5
    click 280 $(( row_y + 137 )); pause 3
    # the end result, before the GIF starts again
    xdotool mousemove 1000 400; hold 1
    record_stop show-all-files
    rm -rf "$SOLUTION/src/Shop.Core/Legacy"
    cp "$WORK/Shop.Core.csproj.orig" "$SOLUTION/src/Shop.Core/Shop.Core.csproj"
    sleep 3
    command "View: Close All Editors" 1
) & scene_wait gif-show-all-files; fi

if wants gif-drag-and-drop; then (
    scene_start gif-drag-and-drop
    reset
    # In the work copy only (put back afterwards): a solution folder "tools" to drag Shop.Generators into, and a C# file
    # at the top of Shop.Core to drag into Pricing
    cp "$SOLUTION/Contoso.slnx" "$WORK/Contoso.slnx.orig"
    # Rewritten in place: sed -i replaces the file, which the solution's watcher sees as deleted (the folder did not show)
    slnx="$(sed 's|^</Solution>|  <Folder Name="/tools/" />\n</Solution>|' "$SOLUTION/Contoso.slnx")"
    printf '%s\n' "$slnx" > "$SOLUTION/Contoso.slnx"
    sleep 3
    close_panel
    tree_focus; tree_open Contoso src Shop.Core
    # Created while Shop.Core is open: the tree only sees new files of a project it shows (and then lists them once
    # MSBuild evaluated the project again)
    printf 'namespace Shop.Core;\n\npublic record Coupon(string Code, decimal Percent);\n' > "$SOLUTION/src/Shop.Core/Coupon.cs"
    sleep 5
    # Rows now: 0 Contoso, 1 Solution Items, 2 src, 3 Shop.Api, 4 Shop.Core, 5 Dependencies, 6 Catalog, 7 Orders, 8 Pricing,
    # 9 Coupon.cs, 10 Shop.Generators, 11 Shop.Storefront, 12 Shop.Web, 13 Shop.Worker, 14 tests, 15 tools
    xdotool mousemove 1000 600; pause 2
    record_start
    pause 1
    # Coupon.cs onto Pricing (it opens while the pointer rests on it); the namespace question, drawn in the window:
    # Update Namespace, the third of three buttons (Skip, Cancel, Update Namespace), which opens the file
    drag 70 "$(row_y 9)" 330 "$(row_y 8)" 1.5; pause 0.3
    center_dialog; pause 2.5
    debug_shot drag-and-drop-dialog
    click_dialog_button 3 3; pause 2.5
    # Pricing is open now, Coupon.cs selected: 9 Discounts, 10 Coupon.cs, 11 PriceCalculator.cs, 12 Shop.Generators, ...,
    # 17 tools. Shop.Generators onto the collapsed tools solution folder, which opens with it selected
    drag 70 "$(row_y 12)" 330 "$(row_y 17)"; pause 3
    xdotool mousemove 1000 400; pause 1
    record_stop drag-and-drop
    command "File: Save All" 1
    command "View: Close All Editors" 1
    cp "$WORK/Contoso.slnx.orig" "$SOLUTION/Contoso.slnx"
    rm -f "$SOLUTION/src/Shop.Core/Coupon.cs" "$SOLUTION/src/Shop.Core/Pricing/Coupon.cs"
    sleep 3
) & scene_wait gif-drag-and-drop; fi

if wants gif-central-packages; then (
    scene_start gif-central-packages
    # The work copy moves to Central Package Management: the versions into Directory.Packages.props (an override in
    # Shop.Core.NUnitTests, a global package), the Version attributes out of the projects. Put back and restored
    # afterwards: the other scenes don't know it
    (cd "$SOLUTION" && find src tests -name '*.csproj' -print0 | tar cf "$WORK/csproj.tar" --null -T -)
    cat > "$SOLUTION/Directory.Packages.props" <<'XML'
<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="coverlet.collector" Version="6.0.4" />
    <PackageVersion Include="Microsoft.AspNetCore.Components.WebAssembly" Version="10.0.16" />
    <PackageVersion Include="Microsoft.AspNetCore.Components.WebAssembly.DevServer" Version="10.0.16" />
    <PackageVersion Include="Microsoft.CodeAnalysis.CSharp" Version="4.14.0" />
    <PackageVersion Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.13" />
    <PackageVersion Include="Microsoft.EntityFrameworkCore.Sqlite" Version="10.0.13" />
    <PackageVersion Include="Microsoft.Extensions.Hosting" Version="10.0.11" />
    <PackageVersion Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageVersion Include="NUnit" Version="4.3.2" />
    <PackageVersion Include="NUnit.Analyzers" Version="4.7.0" />
    <PackageVersion Include="NUnit3TestAdapter" Version="5.0.0" />
    <PackageVersion Include="Riok.Mapperly" Version="4.3.1" />
    <PackageVersion Include="xunit" Version="2.9.3" />
    <PackageVersion Include="xunit.runner.visualstudio" Version="3.1.4" />
    <PackageVersion Include="xunit.v3" Version="3.2.2" />
  </ItemGroup>
  <ItemGroup>
    <GlobalPackageReference Include="Microsoft.SourceLink.GitHub" Version="8.0.0" />
  </ItemGroup>
</Project>
XML
    find "$SOLUTION/src" "$SOLUTION/tests" -name '*.csproj' -exec sed -i -E '/<PackageReference /s/ Version="[^"]*"//' {} \;
    sed -i 's|<PackageReference Include="Microsoft.NET.Test.Sdk"|& VersionOverride="17.14.0"|' "$SOLUTION/tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj"
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    # The project watchers re-evaluate the projects
    sleep 8
    reset
    command "Notifications: Clear All Notifications" 1
    # The C# extension warns while it reloads the edited projects: do not disturb (warnings and messages stay hidden,
    # the confirmation is a modal dialog, drawn in the window) until the end of the scene
    command "Notifications: Toggle Do Not Disturb Mode" 1
    # The restore's task output reopens the panel, which squeezes the manager: close it with its own button
    close_panel; pause 1
    tree_focus
    xdotool mousemove 1000 600; pause 2
    record_start
    # Dependencies > Packages: the override and the global package
    tree_open Contoso tests Shop.Core.NUnitTests Dependencies Packages
    pause 2
    # Installed: Microsoft.SourceLink.GitHub (selected first) carries the global badge and says where it is set
    command "Open NuGet Package Manager for Solution" 2
    # The installed packages of the solution take a while to list: left out of the GIF
    record_pause
    sleep 40
    record_start
    pause 2
    # Filtered to Microsoft.NET.Test.Sdk and selected: the note names Directory.Packages.props and the override, the
    # project list shows v17.14.1 and v17.14.0 (override)
    click 1000 126; type_text "Test.Sdk"; pause 2
    click 700 235; pause 4
    # Shop.Core.XUnit2Tests checked (the last of the nine project rows, which start at 347 and are 35 px apart), the newest
    # version (the dropdown's first entry), Set for This Project Only: a VersionOverride in that project, no question
    row=$(( 347 + 8 * 35 ))
    click 965 "$row"; pause 1.5
    click 1295 $(( row + 65 )); pause 1.5
    click 1240 $(( row + 89 )); pause 1.5
    click 1437 $(( row + 99 )); xdotool mousemove 760 750; pause 2
    # The restore after the edit takes a while: left out of the GIF
    record_pause
    sleep 25
    record_start
    pause 2
    # Consolidate (the fourth tab), Select all, the Consolidate button: the confirmation, drawn in the window, lists
    # the edits; Consolidate is the second of two buttons (Cancel, Consolidate)
    click 784 88; pause 4
    click 731 160; pause 1
    click 1524 126; pause 1
    # The confirmation lists the edits: read for 2 s once it is there; then the consolidation runs until the list is redrawn
    center_dialog; settle 4; hold 2
    debug_shot central-packages-dialog
    click_dialog_button 2; settle 10
    xdotool mousemove 1000 700; hold 1.5
    record_stop central-packages
    click 1300 52; command "Notifications: Toggle Do Not Disturb Mode" 1
    command "Notifications: Clear All Notifications" 1
    rm -f "$SOLUTION/Directory.Packages.props"
    (cd "$SOLUTION" && tar xf "$WORK/csproj.tar")
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    sleep 5
    command "View: Close All Editors" 1
) & scene_wait gif-central-packages; fi

if wants gif-grpc; then (
    scene_start gif-grpc
    # Shop.Web gets a gRPC reference from a URL in the work copy; the project file is put back, Protos deleted and the
    # packages restored afterwards
    cp "$SOLUTION/src/Shop.Web/Shop.Web.csproj" "$WORK/Shop.Web.csproj.orig"
    reset
    command "Notifications: Clear All Notifications" 1
    close_panel
    tree_focus; tree_open Contoso src
    y="$(shop_web_y)"
    xdotool mousemove 1000 600; pause 2
    record_start
    pause 0.5
    # Add > Service Reference...: the submenu's second group, after the six entries of the first (New Item... to New File)
    click 165 "$y" 3; pause 1.5; click 280 $(( y + 77 )); pause 1.2; click 520 $(( y + 77 + 6 * 24 + 11 ))
    # (the mouse leaves the menu's place: at the side bar's edge it would keep the edge highlighted)
    xdotool mousemove 1000 600; pause 1.5
    # The kind of service, the source, the URL, what to generate (Both comes first in a web project)
    type_text "gRPC"; pause 0.8; key Return; pause 1.5
    type_text "Enter URL"; pause 0.8; key Return; pause 1.5
    type_text "https://raw.githubusercontent.com/grpc/grpc-dotnet/master/examples/Greeter/Proto/greet.proto"; pause 1; key Return; pause 1.5
    key Return; pause 4
    # The download, Grpc.AspNetCore with its restore and the evaluation are left out of the GIF
    record_pause
    for _ in $(seq 120); do grep -q 'Grpc.AspNetCore' "$SOLUTION/src/Shop.Web/Shop.Web.csproj" && break; sleep 1; done
    sleep 12
    # The local copy made older, so Update has something to replace
    printf '// An older copy\n' >> "$SOLUTION/src/Shop.Web/Protos/greet.proto"
    record_start
    # Shop.Web open: Connected Services is its first row, greet.proto (Both) the first row in it
    click 200 "$y"; key Right; pause 1.5
    click 200 $(( y + 20 )); key Right; pause 1.5
    click 200 $(( y + 40 )); pause 1
    # Update gRPC Reference: second item, below Open and a separator
    click 200 $(( y + 40 )) 3; pause 1.5
    click 280 $(( y + 40 + 56 )); pause 4
    # Remove gRPC Reference: third item; the confirmation, drawn in the window: Remove, the second of two buttons
    # (Cancel, Remove)
    click 200 $(( y + 40 )) 3; pause 1.5
    click 280 $(( y + 40 + 88 )); pause 0.3
    center_dialog; pause 2.5
    debug_shot grpc-dialog
    click_dialog_button 2; pause 6
    xdotool mousemove 1000 400; pause 1
    record_stop grpc
    command "Notifications: Clear All Notifications" 1
    cp "$WORK/Shop.Web.csproj.orig" "$SOLUTION/src/Shop.Web/Shop.Web.csproj"
    rm -rf "$SOLUTION/src/Shop.Web/Protos"
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    sleep 5
    command "View: Close All Editors" 1
) & scene_wait gif-grpc; fi

if wants gif-change-signature; then (
    scene_start gif-change-signature
    refactor_ready
    reset
    key ctrl+p; type_text "PriceCalculator.cs"; pause 1.5; key Return; pause 2
    # The language server loads the solution first
    pause 25
    key ctrl+g; type_text "5:20"; key Return; pause 1
    record_start
    pause 1
    # Ctrl+. on the method name: our entry is in the Rewrite group, below the server's Extract base class
    key ctrl+period; pause 2.5; debug_shot change-signature-menu
    key Down; pause 1.2; key Return; pause 4
    # The form: the first name is focused (clicks do not reach this webview under Xvfb, keys do). shift+Tab reaches the down button of
    # the first row, Space presses it (quantity first), two Tabs end in a field, Enter applies
    key shift+Tab; pause 1.2
    key space; pause 2.5
    key Tab; pause 0.6; key Tab; pause 1.5
    key Return; pause 6
    # The call in the worker follows
    key ctrl+p; type_text "Worker.cs"; pause 1.5; key Return; pause 3
    key ctrl+g; type_text "14:30"; key Return; pause 3
    record_stop change-signature
    command "View: Close All Editors" 1
    # The sample is the same for the next scenes
    cp "$REPO/scripts/screenshots/sample/src/Shop.Core/Pricing/PriceCalculator.cs" "$SOLUTION/src/Shop.Core/Pricing/PriceCalculator.cs"
    cp "$REPO/scripts/screenshots/sample/src/Shop.Worker/Worker.cs" "$SOLUTION/src/Shop.Worker/Worker.cs"
) & scene_wait gif-change-signature; fi

if wants gif-unload-reload; then (
    scene_start gif-unload-reload
    reset
    # Worker.cs gets an unsaved change, so Unload asks; Don't Save leaves the file as it was. Unload points the language
    # server at a solution filter (.vs/, the workspace settings): both put back afterwards
    keep_copy "$SOLUTION/.vscode/settings.json" "$WORK/settings.json.orig"
    key ctrl+p; type_text "Worker.cs"; pause 1.5; key Return; pause 2
    key ctrl+End; type_text "// draft"; pause 1
    tree_focus; tree_open Contoso src
    gen_y="$(project_y src Shop.Generators)"; worker_y="$(project_y src Shop.Worker)"
    # (the solution's tooltip from the focusing click goes once the mouse leaves)
    xdotool mousemove 1000 600; pause 2
    record_start
    pause 1
    # Ctrl+click Shop.Generators and Shop.Worker, Unload Project (the second entry of the menu)
    xdotool keydown ctrl; click 200 "$gen_y"; click 200 "$worker_y"; xdotool keyup ctrl; pause 1
    click 200 "$gen_y" 3; pause 1.5
    click 280 $(( gen_y + 43 )); pause 0.3
    # The question about Worker.cs (moved to the middle): Don't Save, the first of three buttons
    center_dialog; pause 3
    click_dialog_button 1 3; pause 1
    xdotool mousemove 1000 600; pause 3
    # Both greyed out as (unloaded), Worker.cs closed; Reload Project is the first entry of the shorter menu
    click 200 "$gen_y" 3; pause 2
    click 280 $(( gen_y + 19 )); pause 1
    xdotool mousemove 1000 600; pause 3
    record_stop unload-reload
    put_back "$SOLUTION/.vscode/settings.json" "$WORK/settings.json.orig"
    rm -rf "$SOLUTION/.vs"
    command "View: Close All Editors" 1
) & scene_wait gif-unload-reload; fi

if wants explorer-location; then (
    scene_start explorer-location
    reset
    # shinobi.solutionExplorer.location: explorer in the workspace settings; sidebar again afterwards (removing the
    # setting would leave the view where it is), then the settings as they were
    keep_copy "$SOLUTION/.vscode/settings.json" "$WORK/settings.json.orig"
    # (without autoReveal the opened file does not unfold the folders in the files section)
    printf '{\n  "shinobi.solutionExplorer.location": "explorer",\n  "explorer.autoReveal": false\n}\n' > "$SOLUTION/.vscode/settings.json"
    pause 4
    key ctrl+shift+e; pause 2
    # The section starts low under the files: its top edge dragged up, so both show
    # (its top edge is at 726 since the side bar also holds Endpoints Explorer's collapsed section)
    xdotool mousemove 260 726 mousedown 1; sleep 0.3
    for y in 700 600 500 400 330; do xdotool mousemove 260 "$y"; sleep 0.1; done
    xdotool mouseup 1; pause 1
    key ctrl+alt+l; pause 2
    click 250 700
    tree_open Contoso src Shop.Web
    key ctrl+p; type_text "Shop.Web/Program.cs"; pause 1.5; key Return; pause 3
    xdotool mousemove 1000 900; pause 1
    shot explorer-location
    printf '{\n  "shinobi.solutionExplorer.location": "sidebar"\n}\n' > "$SOLUTION/.vscode/settings.json"
    pause 4
    put_back "$SOLUTION/.vscode/settings.json" "$WORK/settings.json.orig"
    pause 2
    key ctrl+alt+l; pause 2
    command "View: Close All Editors" 1
) & scene_wait explorer-location; fi

if wants startup-project; then (
    scene_start startup-project
    reset
    key ctrl+p; type_text "Shop.Web/Program.cs"; pause 1.5; key Return; pause 2
    tree_focus; tree_open Contoso src
    # The status bar item (left, after Problems' and the Error List's counters, 1.7): a click opens the picker of the projects
    # that can start (at 170, 1.6's place, the click opened the Error List)
    debug_shot startup-project-before
    click 245 988; pause 2
    shot startup-project 1120x1000+0+0
    key Escape
) & scene_wait startup-project; fi

if wants add-new-item-solution; then (
    scene_start add-new-item-solution
    reset
    tree_focus; tree_open Contoso
    # The solution's menu: Add (the first entry) > New Item... (the first of the submenu's second group); the template
    # selected shows what it creates
    click 300 "$TREE_TOP" 3; pause 1.5
    click 380 $(( TREE_TOP + 19 )); pause 1.2
    click 700 $(( TREE_TOP + 19 + 2 * 24 + 11 )); pause 6
    click 550 229; pause 1.5
    xdotool mousemove 1000 800; pause 0.5
    shot add-new-item-solution 1600x620+0+0
    command "View: Close All Editors" 1
) & scene_wait add-new-item-solution; fi

if wants build-events; then (
    scene_start build-events
    # Shop.Web gets a pre-build and a post-build event (targets as Visual Studio writes them) in the work copy; put back afterwards
    cp "$SOLUTION/src/Shop.Web/Shop.Web.csproj" "$WORK/Shop.Web.csproj.orig"
    sed -i '$d' "$SOLUTION/src/Shop.Web/Shop.Web.csproj"
    cat >> "$SOLUTION/src/Shop.Web/Shop.Web.csproj" <<'XML'
  <Target Name="PreBuild" BeforeTargets="PreBuildEvent">
    <Exec Command="dotnet tool restore" />
  </Target>

  <Target Name="PostBuild" AfterTargets="PostBuildEvent">
    <Exec Command="echo Built $(TargetPath)&#xD;&#xA;mkdir -p &quot;$(SolutionDir)artifacts&quot;&#xD;&#xA;cp &quot;$(TargetPath)&quot; &quot;$(SolutionDir)artifacts/&quot;" />
  </Target>

</Project>
XML
    sleep 4
    reset
    tree_focus
    tree_open Contoso src
    # Properties (Alt+Enter), the Build page: Events is its second group
    tree_select Shop.Web; key alt+Return; pause 6
    close_panel
    click 520 162; pause 3
    xdotool mousemove 1000 960; pause 0.5
    shot build-events 1600x810+0+0
    command "View: Close All Editors" 1
    cp "$WORK/Shop.Web.csproj.orig" "$SOLUTION/src/Shop.Web/Shop.Web.csproj"
    sleep 3
) & scene_wait build-events; fi

if wants options; then (
    scene_start options
    # Preview Selected Items off in the user settings: the badge says User. Put back afterwards
    cp "$WORK/profile/User/settings.json" "$WORK/user-settings.json.orig"
    sed -i '0,/{/s//{\n  "shinobi.solutionExplorer.previewSelectedItems": false,/' "$WORK/profile/User/settings.json"
    pause 2
    reset
    command ".NET: Options..." 4
    xdotool mousemove 1000 960; pause 0.5
    shot options
    command "View: Close All Editors" 1
    cp "$WORK/user-settings.json.orig" "$WORK/profile/User/settings.json"
    pause 2
) & scene_wait options; fi

if wants gif-nuget-in-project-files; then (
    scene_start gif-nuget-in-project-files
    # An old Serilog in Shop.Core.csproj of the work copy (nuget.org has newer ones); put back afterwards
    cp "$SOLUTION/src/Shop.Core/Shop.Core.csproj" "$WORK/Shop.Core.csproj.orig"
    sed -i '0,/<ItemGroup>/s//<ItemGroup>\n    <PackageReference Include="Serilog" Version="4.1.0" \/>/' "$SOLUTION/src/Shop.Core/Shop.Core.csproj"
    sleep 3
    reset
    key ctrl+p; type_text "Shop.Core.csproj"; pause 1.5; key Return
    # The versions come from nuget.org: until the underline is there
    pause 10
    # The build's terminal (from the start) has the focus: its own close button, then a click into the editor
    close_panel; pause 1
    click 1000 600
    xdotool mousemove 1000 700
    record_start
    pause 2
    # The hover on the underlined version (line 10)
    xdotool mousemove 960 272; pause 0.3; xdotool mousemove 975 272; pause 4
    xdotool mousemove 1000 700; pause 1
    # Ctrl+Space inside Version="": Serilog's versions, newest first
    key ctrl+g; type_text "10:50"; key Return; pause 1
    key ctrl+space; pause 4
    key Escape; pause 1
    # Ctrl+.: Update Serilog in NuGet Package Manager... (the first quick fix) opens Shop.Core's manager on Updates
    key ctrl+period; pause 3
    key Return; pause 10
    record_stop nuget-in-project-files
    command "View: Close All Editors" 1
    cp "$WORK/Shop.Core.csproj.orig" "$SOLUTION/src/Shop.Core/Shop.Core.csproj"
    sleep 3
) & scene_wait gif-nuget-in-project-files; fi

if wants gif-convert-cpm; then (
    scene_start gif-convert-cpm
    # The work copy moves to Central Package Management; the project files and the solution are put back, the new file
    # deleted and the packages restored afterwards
    (cd "$SOLUTION" && find src tests -name '*.csproj' -print0 | tar cf "$WORK/csproj.tar" --null -T -)
    cp "$SOLUTION/Contoso.slnx" "$WORK/Contoso.slnx.orig"
    reset
    command "Notifications: Clear All Notifications" 1
    close_panel
    tree_focus; tree_open Contoso
    xdotool mousemove 1000 600; pause 2
    record_start
    pause 1
    # Convert to Central Package Management... on the solution's menu (below Manage NuGet Packages... and Manage .NET Tools...)
    click 300 "$TREE_TOP" 3; pause 1.5
    click 400 $(( TREE_TOP + 102 )); pause 0.5
    # The question (Microsoft.NET.Test.Sdk in 17.14.0 and 17.14.1): Use the Highest Version is the default
    center_dialog; pause 4
    key Return; pause 0.5
    # The preview: Convert is the default
    center_dialog; pause 5
    key Return; pause 4
    # Directory.Packages.props in Solution Items, then a project file without versions
    tree_click_empty
    tree_select Solution; key Right; pause 2
    tree_select Directory; key Return; pause 3
    key ctrl+p; type_text "Shop.Core.NUnitTests.csproj"; pause 1.5; key Return; pause 4
    record_stop convert-cpm
    command "Notifications: Clear All Notifications" 1
    command "View: Close All Editors" 1
    rm -f "$SOLUTION/Directory.Packages.props"
    (cd "$SOLUTION" && tar xf "$WORK/csproj.tar")
    cp "$WORK/Contoso.slnx.orig" "$SOLUTION/Contoso.slnx"
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    sleep 5
) & scene_wait gif-convert-cpm; fi

# The Entity Framework scenes: Shop.Web's menu > Entity Framework (313 px below the row, see shop_web_menu); the submenu's
# first entry, Reverse Engineer..., is level with it, then a separator (11 px) and Add Migration..., List Migrations...,
# Update Database..., Generate SQL Script... (24 px apart). Each command opens its form in an editor tab.
# ef_form <row y> <entry below the separator: 0 Add Migration..., 2 Update Database...> [offset of Entity Framework]
ef_form() {
    local menu=$(( $1 + ${3:-313} ))
    click 165 "$1" 3; pause 1.5
    click 260 "$menu"; pause 1.5
    click 560 $(( menu + 24 + 11 + $2 * 24 )); pause 2
}
# Shop.Web's model gets an Orders table (OrderRecord), in the work copy only; ef_put_back puts Shop.Web back and restores it
ef_model_change() {
    cp -r "$SOLUTION/src/Shop.Web" "$WORK/Shop.Web.orig"
    local web="$SOLUTION/src/Shop.Web"
    (cd "$SOLUTION" && dotnet tool restore >/dev/null)
    sed -i 's|^    public DbSet<Customer> Customers => Set<Customer>();|&\n    public DbSet<OrderRecord> Orders => Set<OrderRecord>();|' "$web/Data/ShopDbContext.cs"
    printf '\npublic class OrderRecord\n{\n    public int Id { get; set; }\n    public int CustomerId { get; set; }\n    public decimal Total { get; set; }\n}\n' >> "$web/Data/ShopDbContext.cs"
    # Built, so the form's search for the DbContexts (dotnet ef dbcontext list builds the project) takes a moment only
    (cd "$web" && dotnet build -v q -nologo >/dev/null)
}
ef_put_back() {
    command "View: Close All Editors" 1
    command "Terminal: Kill All Terminals" 2
    command "Notifications: Clear All Notifications" 1
    rm -rf "$SOLUTION/src/Shop.Web"
    cp -r "$WORK/Shop.Web.orig" "$SOLUTION/src/Shop.Web"
    rm -rf "$WORK/Shop.Web.orig"
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    sleep 5
}

if wants gif-entity-framework; then (
    scene_start gif-entity-framework
    # Add Migration... on Shop.Web, whose model has a new table: the form (its DbContext found), a name typed and the command
    # line following it; Run builds and scaffolds AddOrders in the terminal, and its files appear under Migrations.
    # Needs nuget.org
    ef_model_change
    sleep 3
    reset
    command "Notifications: Clear All Notifications" 1
    close_panel
    tree_focus; tree_open Contoso src Shop.Web Migrations
    y="$(shop_web_y)"
    xdotool mousemove 1000 600; pause 2
    record_start
    pause 1
    ef_form "$y" 0
    debug_shot ef-gif-1
    # dotnet ef looks for the DbContexts (it builds Shop.Web): left out of the GIF
    record_pause; sleep 15; record_start
    debug_shot ef-gif-2
    pause 1
    # The name field has the focus: the command line follows the name
    type_text "AddOrders"; pause 2
    hold 2.5
    debug_shot ef-gif-3
    # Run (below the command line, at the right): the form closes, the build and dotnet ef run in the terminal (left out
    # while they run)
    xdotool mousemove 1552 488; hold 0.8
    click 1552 488; pause 3
    record_pause; sleep 25; record_start
    debug_shot ef-gif-4
    xdotool mousemove 1000 600
    hold 4
    record_stop entity-framework
    ef_put_back
) & scene_wait gif-entity-framework; fi

if wants entity-framework-add-migration; then (
    scene_start entity-framework-add-migration
    ef_model_change
    sleep 3
    reset
    command "Notifications: Clear All Notifications" 1
    close_panel
    tree_focus; tree_open Contoso src
    ef_form "$(shop_web_y)" 0
    wait_editor entity-framework-add-migration || exit 1
    # The DbContext found (dotnet ef dbcontext list), then the name and its command line
    sleep 15
    type_text "AddOrders"; pause 5
    command "Notifications: Clear All Notifications" 1
    click 1100 278; xdotool mousemove 1000 990; pause 1
    # The form down to Run
    shot entity-framework-add-migration 1600x530+0+0
    ef_put_back
) & scene_wait entity-framework-add-migration; fi

if wants entity-framework-update-database; then (
    scene_start entity-framework-update-database
    # Two migrations, InitialCreate applied to shop.db and AddOrders not: the target list says which
    ef_model_change
    (cd "$SOLUTION/src/Shop.Web" && dotnet ef migrations add AddOrders >/dev/null && dotnet ef database update InitialCreate >/dev/null)
    sleep 3
    reset
    command "Notifications: Clear All Notifications" 1
    close_panel
    tree_focus; tree_open Contoso src
    ef_form "$(shop_web_y)" 2
    wait_editor entity-framework-update-database || exit 1
    # The DbContext and the migrations (dotnet ef migrations list connects to shop.db)
    sleep 20
    debug_shot ef-update-1
    command "Notifications: Clear All Notifications" 1
    # The Target migration list open (the pointer leaves it: no option under it is highlighted)
    click 1100 278; pause 1.5
    xdotool mousemove 1000 990; pause 1
    shot entity-framework-update-database 1600x530+0+0
    key Escape
    ef_put_back
) & scene_wait entity-framework-update-database; fi

if wants entity-framework-6; then (
    scene_start entity-framework-6
    reset
    # A copy of src/__fixtures__/entity-framework-6 (Shop.Ef6: EF6 on net10.0) with a NuGet packages folder of its own in the
    # work folder (the command line names the ef6 of the EntityFramework package, else in the home folder), built
    # beforehand. Enable Migrations... on Shop.Ef6, then the window goes back to Contoso
    cp -r "$REPO/src/__fixtures__/entity-framework-6" "$WORK/Shop6"
    printf '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <config>\n    <add key="globalPackagesFolder" value="%s" />\n  </config>\n</configuration>\n' \
        "$WORK/packages" > "$WORK/Shop6/nuget.config"
    (cd "$WORK/Shop6" && dotnet build Shop6.slnx -v q -nologo >/dev/null)
    open_folder "$WORK/Shop6"
    pause 5
    # Rows: 0 Shop6, 1 Shop.Both, 2 Shop.Ef6 (the solution starts closed)
    click 200 "$TREE_TOP"; pause 3
    debug_shot ef6-1
    y="$(row_y 2)"
    click 165 "$y" 3; pause 1.5
    debug_shot ef6-2
    click 260 $(( y + 313 )); pause 1.5
    debug_shot ef6-3
    # Enable Migrations... (after Add Migration..., List Migrations..., Update Database..., Generate SQL Script...)
    click 560 $(( y + 313 + 24 + 11 + 4 * 24 )); pause 2
    wait_editor entity-framework-6 || exit 1
    # The DbContext found, then the command line of the package's ef6
    sleep 15
    command "Notifications: Clear All Notifications" 1
    xdotool mousemove 1000 990; pause 1
    # The form down to Run
    shot entity-framework-6-enable-migrations 1600x690+0+0
    command "View: Close All Editors" 1
    close_panel
    open_folder "$SOLUTION"
) & scene_wait entity-framework-6; fi

if wants gif-extract-class; then (
    scene_start gif-extract-class
    refactor_ready
    reset
    key ctrl+p; type_text "Order.cs"; pause 1.5; key Return; pause 2
    # The language server loads the solution first
    pause 25
    # The cursor on the class name (line 5)
    key ctrl+g; type_text "5:15"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    # Ctrl+.: Extract class (choose members)... is the third entry of the Extract group
    key ctrl+period; pause 2.5
    key Down; pause 0.6; key Down; pause 0.8; key Return; pause 4
    # The form (keys only: clicks do not reach it under Xvfb): the name, then Tab past Generate into, Select all and
    # Deselect all to the members; _lines, Lines and Total move, Enter extracts
    type_text "OrderLines"; pause 1
    key Tab; key Tab; key Tab; key Tab; pause 0.5
    key space; pause 1.2
    key Tab; pause 0.3; key space; pause 1.2
    key Tab; pause 0.3; key space; pause 2.5
    key Return; pause 6
    # Order keeps forwarding members; the new class in OrderLines.cs
    key ctrl+p; type_text "OrderLines.cs"; pause 1.5; key Return; pause 3
    record_stop extract-class
    command "View: Close All Editors" 1
    rm -f "$SOLUTION/src/Shop.Core/Orders/OrderLines.cs"
    cp "$REPO/scripts/screenshots/sample/src/Shop.Core/Orders/Order.cs" "$SOLUTION/src/Shop.Core/Orders/Order.cs"
    sleep 3
) & scene_wait gif-extract-class; fi

if wants gif-extract-superclass; then (
    scene_start gif-extract-superclass
    refactor_ready
    reset
    key ctrl+p; type_text "Order.cs"; pause 1.5; key Return; pause 2
    # The language server loads the solution first
    pause 25
    key ctrl+g; type_text "5:15"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    # Ctrl+.: Extract superclass (choose members)... is the fourth entry of the Extract group
    key ctrl+period; pause 2.5
    key Down; pause 0.5; key Down; pause 0.5; key Down; pause 0.8; key Return; pause 4
    # The form: OrderBase as proposed; Tab past Generate into, Use OrderBase instead..., Select all and Deselect all to the
    # members; _lines, Lines (then past its abstract box) and Total move up, Enter extracts. Add stays and uses _lines,
    # which becomes protected
    key Tab; key Tab; key Tab; key Tab; key Tab; pause 0.5
    key space; pause 1.2
    key Tab; pause 0.3; key space; pause 1.2
    key Tab; key Tab; pause 0.3; key space; pause 2.5
    key Return; pause 6
    key ctrl+p; type_text "OrderBase.cs"; pause 1.5; key Return; pause 3
    record_stop extract-superclass
    command "View: Close All Editors" 1
    rm -f "$SOLUTION/src/Shop.Core/Orders/OrderBase.cs"
    cp "$REPO/scripts/screenshots/sample/src/Shop.Core/Orders/Order.cs" "$SOLUTION/src/Shop.Core/Orders/Order.cs"
    sleep 3
) & scene_wait gif-extract-superclass; fi

if wants gif-extract-interface; then (
    scene_start gif-extract-interface
    refactor_ready
    reset
    key ctrl+p; type_text "Order.cs"; pause 1.5; key Return; pause 2
    # The language server loads the solution first
    pause 25
    close_panel; click 1000 500
    key ctrl+g; type_text "5:15"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    # Ctrl+.: Extract interface (choose members)... is the last (sixth) entry of the Extract group
    key ctrl+period; pause 2.5
    debug_shot extract-interface-menu
    key Down; key Down; key Down; key Down; key Down; pause 0.8; key Return; pause 4
    debug_shot extract-interface-form
    # The form (keys only): the proposed name is selected, IReadOnlyOrder replaces it; Tab past Generate into, Use ...
    # instead, Select all, Deselect all, Lines and Total to Add, which Space unchecks; Enter extracts
    type_text "IReadOnlyOrder"; pause 1
    key Tab; key Tab; key Tab; key Tab; key Tab; key Tab; key Tab; pause 0.5
    key space; pause 2.5
    debug_shot extract-interface-choice
    key Return; pause 5
    # Order implements it; the interface in IReadOnlyOrder.cs
    key ctrl+p; type_text "IReadOnlyOrder.cs"; pause 1.5; key Return; pause 3
    record_stop extract-interface
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-extract-interface; fi

if wants gif-pull-members-up; then (
    scene_start gif-pull-members-up
    refactor_ready
    # BulkDiscount gets two members of its own in the work copy (put back afterwards); they move up to IDiscount
    cat > "$SOLUTION/src/Shop.Core/Pricing/Discounts/BulkDiscount.cs" <<'CS'
namespace Shop.Core.Pricing;

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : IDiscount
{
    public string Name => "Bulk discount";

    public bool AppliesTo(int quantity) => quantity >= 10;

    public decimal Amount(decimal total, int quantity) => AppliesTo(quantity) ? total * 0.1m : 0;
}
CS
    sleep 2
    reset
    key ctrl+p; type_text "BulkDiscount.cs"; pause 1.5; key Return; pause 2
    pause 25
    close_panel; click 1000 500
    # The cursor on AppliesTo (checked in the form at the start)
    key ctrl+g; type_text "8:20"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    # Ctrl+.: Pull members up... is the last entry, below the quick fixes (Use block body...), Extract base class... and Change signature...
    key ctrl+period; pause 2.5
    debug_shot pull-up-menu
    key Down; key Down; key Down; key Down; key Down; pause 0.8; key Return; pause 4
    debug_shot pull-up-form
    # The form asks no name, so nothing in it has the focus: Ctrl+1 gives it to the form (Tab alone moved through the
    # workbench and Space started the debugger). Tab to the target (IDiscount, the only one), Select all, Deselect all and
    # Name, which Space checks; Enter pulls up
    key ctrl+1; pause 0.5
    debug_shot pull-up-focus
    key Tab; key Tab; key Tab; key Tab; pause 0.5
    key space; pause 2.5
    debug_shot pull-up-choice
    key Return; pause 5
    key ctrl+p; type_text "IDiscount.cs"; pause 1.5; key Return; pause 3
    record_stop pull-members-up
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-pull-members-up; fi

if wants gif-move-type-to-namespace; then (
    scene_start gif-move-type-to-namespace
    refactor_ready
    reset
    # BulkDiscount is in the Discounts folder but in the namespace Shop.Core.Pricing: it moves to Shop.Core.Pricing.Discounts,
    # and the files that use it (Worker.cs, two test files) get the using
    key ctrl+p; type_text "BulkDiscount.cs"; pause 1.5; key Return; pause 2
    pause 25
    close_panel; click 1000 500
    key ctrl+g; type_text "4:16"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    # Ctrl+.: Move type to namespace... is the eighth entry: six of the Extract group, Use base type where possible...
    key ctrl+period; pause 2.5
    debug_shot move-type-menu
    key Down; key Down; key Down; key Down; key Down; key Down; key Down; pause 0.8; key Return; pause 4
    debug_shot move-type-form
    # The form: the namespace is selected; End, then the rest typed (the solution's namespaces are suggested); Enter moves
    key End; pause 0.5
    type_text ".Discounts"; pause 2
    debug_shot move-type-choice
    key Return; pause 5
    key ctrl+p; type_text "Worker.cs"; pause 1.5; key Return; pause 3
    record_stop move-type-to-namespace
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-move-type-to-namespace; fi

if wants gif-extract-partial; then (
    scene_start gif-extract-partial
    refactor_ready
    reset
    key ctrl+p; type_text "Order.cs"; pause 1.5; key Return; pause 2
    pause 25
    close_panel; click 1000 500
    key ctrl+g; type_text "5:15"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    key ctrl+period; pause 2.5
    debug_shot extract-partial-menu
    key Down; key Down; key Down; key Down; pause 0.8; key Return; pause 4
    debug_shot extract-partial-form
    # The form: the part's name Editing replaces the proposed one; Tab to Deselect all (Space), then to Add (Space): only
    # Add moves to Order.Editing.cs; Enter moves it
    type_text "Editing"; pause 1
    key Tab; key Tab; pause 0.3; key space; pause 1.2
    key Tab; key Tab; key Tab; key Tab; pause 0.3; key space; pause 2.5
    debug_shot extract-partial-choice
    key Return; pause 5
    key ctrl+p; type_text "Order.Editing.cs"; pause 1.5; key Return; pause 3
    record_stop extract-partial
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-extract-partial; fi

if wants gif-push-members-down; then (
    scene_start gif-push-members-down
    refactor_ready
    # BulkDiscount derives from a Discount class in the work copy (put back afterwards); MinimumQuantity and Rate, which only
    # BulkDiscount uses, move down to it
    cat > "$SOLUTION/src/Shop.Core/Pricing/Discounts/BulkDiscount.cs" <<'CS'
namespace Shop.Core.Pricing;

/// <summary>A discount with a name</summary>
public class Discount
{
    public string Name { get; init; } = "Discount";

    public int MinimumQuantity { get; init; } = 10;

    public decimal Rate { get; init; } = 0.1m;
}

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : Discount, IDiscount
{
    public decimal Amount(decimal total, int quantity) => quantity >= MinimumQuantity ? total * Rate : 0;
}
CS
    sleep 2
    reset
    key ctrl+p; type_text "BulkDiscount.cs"; pause 1.5; key Return; pause 2
    pause 25
    close_panel; click 1000 500
    # The cursor on MinimumQuantity (checked in the form at the start)
    key ctrl+g; type_text "8:20"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    key ctrl+period; pause 2.5
    debug_shot push-down-menu
    # Ctrl+.: Push members down... is the second entry, below Extract base class...
    key Down; pause 0.8; key Return; pause 4
    debug_shot push-down-form
    # The form asks no name: Ctrl+1 gives it the focus. Tab past BulkDiscount, Leave an abstract declaration, Select all,
    # Deselect all, Name and MinimumQuantity to Rate, which Space checks; Enter pushes down
    key ctrl+1; pause 0.5
    key Tab; key Tab; key Tab; key Tab; key Tab; key Tab; key Tab; pause 0.5
    key space; pause 2.5
    debug_shot push-down-choice
    key Return; pause 5
    debug_shot push-down-result
    pause 2
    record_stop push-members-down
    # (a form left open, or an editor changed by a wrong entry, would spoil the next scenes)
    key Escape; command "File: Revert File" 1
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-push-members-down; fi

if wants gif-use-base-type; then (
    scene_start gif-use-base-type
    refactor_ready
    # In the work copy BulkDiscount derives from QuantityDiscount and implements IDiscount, and DiscountReport uses it:
    # Describe needs only Amount (IDiscount has it), Threshold only MinimumQuantity (QuantityDiscount has it); with IDiscount
    # chosen, Describe takes an IDiscount and Threshold keeps BulkDiscount
    cat > "$SOLUTION/src/Shop.Core/Pricing/Discounts/BulkDiscount.cs" <<'CS'
namespace Shop.Core.Pricing;

/// <summary>A discount from a number of items on</summary>
public abstract class QuantityDiscount
{
    public abstract int MinimumQuantity { get; }
}

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : QuantityDiscount, IDiscount
{
    public override int MinimumQuantity => 10;

    public decimal Amount(decimal total, int quantity) => quantity >= MinimumQuantity ? total * 0.1m : 0;
}

public static class DiscountReport
{
    public static string Describe(BulkDiscount discount, decimal total, int quantity) =>
        $"{discount.Amount(total, quantity):0.00} off";

    public static string Threshold(BulkDiscount discount) => $"from {discount.MinimumQuantity} items";
}
CS
    sleep 2
    reset
    key ctrl+p; type_text "BulkDiscount.cs"; pause 1.5; key Return; pause 2
    pause 25
    close_panel; click 1000 500
    # The cursor on BulkDiscount's name
    key ctrl+g; type_text "10:16"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    key ctrl+period; pause 2.5
    debug_shot use-base-menu
    # Ctrl+.: Use base type where possible... is the sixth entry, below the five of the Extract group
    key Down; key Down; key Down; key Down; key Down; pause 0.8; key Return; pause 6
    debug_shot use-base-form
    # The form: Ctrl+1 gives it the focus, Tab reaches the chosen target (QuantityDiscount), Down chooses IDiscount; Tab past
    # Cancel to Use, Enter applies
    key ctrl+1; pause 0.5
    key Tab; pause 0.5
    key Down; pause 2.5
    debug_shot use-base-choice
    key Tab; key Tab; pause 0.3
    key Return; pause 8
    debug_shot use-base-result
    pause 2
    record_stop use-base-type
    # (a form left open, or an editor changed by a wrong entry, would spoil the next scenes)
    key Escape; command "File: Revert File" 1
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-use-base-type; fi

if wants gif-convert-abstract-class; then (
    scene_start gif-convert-abstract-class
    refactor_ready
    # In the work copy BulkDiscount derives from an abstract class Discount with a body in Describe (put back afterwards)
    cat > "$SOLUTION/src/Shop.Core/Pricing/Discounts/BulkDiscount.cs" <<'CS'
namespace Shop.Core.Pricing;

/// <summary>A discount on the total of an order</summary>
public abstract class Discount
{
    public abstract decimal Amount(decimal total, int quantity);

    public virtual string Describe(decimal total, int quantity) => $"{Amount(total, quantity):0.00} off";
}

/// <summary>10% off from 10 items on</summary>
public class BulkDiscount : Discount, IDiscount
{
    public override decimal Amount(decimal total, int quantity) => quantity >= 10 ? total * 0.1m : 0;
}
CS
    sleep 2
    reset
    key ctrl+p; type_text "BulkDiscount.cs"; pause 1.5; key Return; pause 2
    pause 25
    close_panel; click 1000 500
    # The cursor on Discount's name
    key ctrl+g; type_text "4:25"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    key ctrl+period; pause 2.5
    debug_shot convert-menu
    # Ctrl+.: Convert abstract class to interface... is the seventh entry, below the six of the Extract group
    key Down; key Down; key Down; key Down; key Down; key Down; pause 0.8; key Return; pause 4
    debug_shot convert-form
    # The form: Ctrl+1 gives it the focus; Tab to Keep them as default interface members, Space checks it (without it
    # Describe could not stay); Tab past Cancel to Convert, Enter converts
    key ctrl+1; pause 0.5
    key Tab; pause 0.5
    key space; pause 2.5
    debug_shot convert-choice
    key Tab; key Tab; pause 0.3
    key Return; pause 6
    debug_shot convert-result
    pause 2
    record_stop convert-abstract-class
    # (a form left open, or an editor changed by a wrong entry, would spoil the next scenes)
    key Escape; command "File: Revert File" 1
    command "View: Close All Editors" 1
    restore_sources
    sleep 3
) & scene_wait gif-convert-abstract-class; fi

if wants solution-filter; then (
    scene_start solution-filter
    reset
    # Visual Studio's solution filter: Shop.slnf loads Shop.Web and Shop.Core of the nine projects (paths as Visual Studio writes them)
    cat > "$SOLUTION/Shop.slnf" <<'JSON'
{
  "solution": {
    "path": "Contoso.slnx",
    "projects": [
      "src\\Shop.Core\\Shop.Core.csproj",
      "src\\Shop.Web\\Shop.Web.csproj"
    ]
  }
}
JSON
    # Open Solution... lists it next to Contoso.slnx
    command ".NET: Open Solution..." 2
    type_text "Shop.slnf"; pause 1; key Return; pause 6
    tree_focus
    tree_open Contoso src
    # The solution's menu: Show Unloaded Projects and Save As Solution Filter... in its last group; the row keeps the funnel and "Shop (2 of 9 projects)"
    click 400 "$TREE_TOP" 3
    pause 2
    shot solution-filter
    key Escape
    # The scenes after this one need the whole solution
    command ".NET: Open Solution..." 2
    type_text "Contoso.slnx"; pause 1; key Return; pause 6
    rm -f "$SOLUTION/Shop.slnf"
) & scene_wait solution-filter; fi

if wants any-project-types; then (
    scene_start any-project-types
    reset
    # A copy of src/__fixtures__/any-project-types (only its .slnx: with two solutions the extension asks which one), then
    # the window goes back to Contoso
    cp -r "$REPO/src/__fixtures__/any-project-types" "$WORK/AnyProjectTypes"
    rm -f "$WORK/AnyProjectTypes/AnyProjectTypes.sln"
    open_folder "$WORK/AnyProjectTypes"
    # MSBuild reads the four projects first
    pause 10
    # A click opens the solution, a project or a folder (the solution starts closed). Rows: 0 AnyProjectTypes, 1 Db; once
    # open 2 Tables, 3 Customer.sql, 4 docker-compose, 5 Shared, 6 web.client; once open 7 src, 8 main.js
    click 200 "$TREE_TOP"; pause 3
    click 200 "$(row_y 1)"; pause 3
    click 200 "$(row_y 2)"; pause 2
    click 200 "$(row_y 6)"; pause 3
    click 200 "$(row_y 7)"; pause 2
    # Customer.sql in the editor
    click 200 "$(row_y 3)"; key Return; pause 2
    xdotool mousemove 1000 900; pause 1
    shot any-project-types 1100x352+0+0
    command "View: Close All Editors" 1
    open_folder "$SOLUTION"
) & scene_wait any-project-types; fi

if wants gif-fsharp-order; then (
    scene_start gif-fsharp-order
    reset
    # A copy of src/__fixtures__/fsharp-order, restored and built beforehand (the build in the GIF then only compiles);
    # without the preview on click, so the project file stays in the editor. Then the window goes back to Contoso
    cp -r "$REPO/src/__fixtures__/fsharp-order" "$WORK/FsOrder"
    mkdir -p "$WORK/FsOrder/.vscode"
    printf '{\n  "shinobi.solutionExplorer.previewSelectedItems": false\n}\n' > "$WORK/FsOrder/.vscode/settings.json"
    (cd "$WORK/FsOrder" && dotnet build Order.slnx -v q -nologo >/dev/null)
    open_folder "$WORK/FsOrder"
    pause 5
    # The solution, FsOrder and Geometry opened with clicks (the solution starts closed)
    click 200 "$TREE_TOP"; pause 3
    click 200 "$(row_y 1)"; pause 3
    click 200 "$(row_y 4)"; pause 2
    key ctrl+p; type_text "FsOrder.fsproj"; pause 1.5; key Return; pause 2
    # (the folder's shell terminal opens in the panel)
    close_panel
    # Rows: 0 Order, 1 FsOrder, 2 Dependencies, 3 Types.fs, 4 Geometry, 5 Area.fs, 6 Report.fs, 7 README.md
    xdotool mousemove 1000 350; pause 1
    record_start
    pause 1.5
    # Move Down on Types.fs (below Add Above and Add Below): Geometry\Area.fs now comes first, in the tree and the project file
    click 200 "$(row_y 3)" 3; pause 1.5
    click 280 $(( $(row_y 3) + 102 )); pause 3
    # The build fails: Area.fs uses Shape from Types.fs
    key ctrl+shift+b; pause 9
    # Types.fs (now row 5) focused, Alt+Up moves it back
    click 200 "$(row_y 5)"; pause 1
    key alt+Up; pause 3
    # Add Below > New Item... on Types.fs: a Source File "Shapes" lands right below it
    click 200 "$(row_y 3)" 3; pause 1.5
    click 280 $(( $(row_y 3) + 78 )); pause 1.5
    click 548 $(( $(row_y 3) + 79 )); pause 5
    click 534 173; pause 1.5
    click 1100 515; key ctrl+a; type_text "Shapes.fs"; pause 1
    click 1551 562; pause 4
    # The project file: Shapes.fs between Types.fs and Geometry\Area.fs
    click 540 52; xdotool mousemove 1000 350; pause 3
    record_stop fsharp-order
    command "View: Close All Editors" 1
    close_panel
    open_folder "$SOLUTION"
) & scene_wait gif-fsharp-order; fi

if wants gif-code-coverage; then (
    scene_start gif-code-coverage
    reset
    # A copy of src/__fixtures__/code-coverage (coverlet.collector, net8.0 and net10.0; Multiply is tested on net10.0
    # only, Divide not at all), built beforehand; Calculator.cs in the editor. Run with Coverage on all tests: the Test
    # Coverage view lists the file, the gutter marks Add, Subtract and Multiply covered (the union of both frameworks),
    # Divide missed; a build clears it. Then the window goes back to Contoso
    cp -r "$REPO/src/__fixtures__/code-coverage" "$WORK/Coverage"
    (cd "$WORK/Coverage" && dotnet build Coverage.slnx -v q -nologo >/dev/null)
    open_folder "$WORK/Coverage"
    pause 5
    command "Testing: Focus on Test Explorer View" 3
    # (the test projects are listed once MSBuild read them)
    pause 10
    key ctrl+p; type_text "Calculator.cs"; pause 1.5; key Return; pause 3
    close_panel
    xdotool mousemove 900 990; pause 1
    debug_shot coverage-before
    record_start
    pause 1.5
    # Run Tests with Coverage in the view's toolbar (the fourth button)
    click 394 52; xdotool mousemove 900 990; pause 4
    # The two frameworks run through dotnet test: the rest of the wait is left out of the GIF
    record_pause
    sleep 30
    record_start
    pause 4
    debug_shot coverage-shown
    # A build clears the coverage (the gutter and the Test Coverage view)
    key ctrl+shift+b; pause 8
    debug_shot coverage-cleared
    # The Testing view, the editor and the build's output, without the title and status bars (the pointer rests on the
    # status bar, out of the picture)
    record_stop code-coverage 1600x945+0+35 960
    command "View: Close All Editors" 1
    close_panel
    open_folder "$SOLUTION"
) & scene_wait gif-code-coverage; fi

if wants resx-editor; then (
    scene_start resx-editor
    reset
    # Shop.Web's Resources/Labels.resx next to Labels.de.resx: a column per culture, SoldOut has no German value (marked
    # and counted)
    tree_focus; tree_open Contoso src Shop.Web Resources
    key ctrl+p; type_text "Labels.resx"; pause 1.5; key Return
    if wait_editor resx-editor; then
        pause 4
        close_panel
        xdotool mousemove 1000 960; pause 1
        shot resx-editor
    fi
    command "View: Close All Editors" 1
) & scene_wait resx-editor; fi

if wants http-files; then (
    scene_start http-files
    reset
    # Shop.Api runs without the debugger on its http profile's port, in its own process group (stop_app ends it)
    setsid dotnet run --no-build --project "$SOLUTION/src/Shop.Api" --urls http://localhost:5280 >"$WORK/api.log" 2>&1 &
    APP_PID=$!
    for _ in $(seq 1 40); do curl -s -o /dev/null http://localhost:5280/api/products/ && break; sleep 1; done
    key ctrl+p; type_text "Shop.Api.http"; pause 1.5; key Return; pause 4
    # Endpoints Explorer opens below the Solution Explorer with Shop.Api's minimal API endpoints
    command "Endpoints Explorer: Focus on Endpoints Explorer View" 3
    close_panel
    # Send request above the second request (GET {{Shop_Api_HostAddress}}/api/products/{{product}}, line 11): the
    # response opens beside the editor
    click 578 305; pause 5
    xdotool mousemove 1000 990; pause 1
    debug_shot http-files
    shot http-files
    stop_app
    command "View: Close All Editors" 1
    # Endpoints Explorer folded again (its title row), so the tree has its height in the next scenes
    click 130 847; pause 1
    debug_shot http-files-after
) & scene_wait http-files; fi

if wants dotnet-tools; then (
    scene_start dotnet-tools
    reset
    # Installed, filtered to dotnet-ef (the sample's tool manifest has it; the filter also hides the global tools of the
    # machine that takes the shot) and selected: the details show where it is installed and the command it provides
    command ".NET: Manage .NET Tools..." 2
    if wait_editor dotnet-tools; then
        pause 6
        close_panel
        click 1000 153; type_text "dotnet-ef"; pause 2
        click 700 270; pause 8
        xdotool mousemove 1000 990; pause 1
        shot dotnet-tools
    fi
    command "View: Close All Editors" 1
) & scene_wait dotnet-tools; fi

if wants scaffolding; then (
    scene_start scaffolding
    reset
    tree_focus; tree_open Contoso src
    y="$(shop_web_y)"
    # Shop.Web > Add > New Scaffolded Item... (the submenu's fourth entry, after New Item..., Existing Item... and
    # Existing Item As Link...)
    click 165 "$y" 3; pause 1.5
    click 280 $(( y + 77 )); pause 1.2
    debug_shot scaffolding-menu
    click 520 $(( y + 77 + 3 * 24 ))
    if wait_editor scaffolding; then
        pause 5
        close_panel
        # Razor Pages using Entity Framework (CRUD), the tenth scaffolder (rows 28 px apart from 173; 1.7 added the two API
        # with read/write endpoints before it), opened: its page offers the classes of Shop.Web and the projects it references,
        # and the sample's ShopDbContext
        click 660 425; pause 1.5
        debug_shot scaffolding-tab
        # Add (below the list, at the right) opens its page
        click 1552 692; pause 5
        # Model class: Customer, the third in the list (BulkDiscount, CatalogClient, Customer, ...: alphabetical, a class added
        # to the sample before it moves it)
        click 1118 137; pause 1
        debug_shot scaffolding-list
        click 760 $(( 163 + 2 * 22 )); pause 1.5
        xdotool mousemove 1000 960; pause 1
        shot scaffolding
    fi
    command "View: Close All Editors" 1
) & scene_wait scaffolding; fi

if wants publish-container; then (
    scene_start publish-container
    reset
    # Publish..., New profile, Target: Container registry: the settings of Visual Studio's Docker Container Registry
    # target with the .NET SDK build. Nothing is written (the tab is closed before Finish)
    shop_web_menu 503
    if wait_editor publish-container; then
        pause 5
        close_panel
        # Target (the tab starts on Publish to a folder when the project has no profile): Container registry
        click 1118 137; pause 1
        debug_shot publish-container-list
        click 722 185; pause 2
        debug_shot publish-container-tab
        xdotool mousemove 1000 960; pause 1
        shot publish-container
    fi
    command "View: Close All Editors" 1
) & scene_wait publish-container; fi

if wants nuget-block-updates; then (
    scene_start nuget-block-updates
    reset
    # Shop.Web's manager on Installed, the context menu of a package: Block Updates
    shop_web_menu 254
    if wait_editor nuget-block-updates; then
        pause 15
        close_panel
        # The first package (Microsoft.EntityFrameworkCore.Design, a newer version available): its menu
        click 700 250; pause 2
        click 700 250 3; pause 1.5
        debug_shot nuget-block-updates-tab
        shot nuget-block-updates
    fi
    key Escape
    command "View: Close All Editors" 1
) & scene_wait nuget-block-updates; fi

if wants inline-values; then (
    scene_start inline-values
    reset
    # A breakpoint on the return of Quote.For (Shop.Api), Shop.Api started in the debugger (Debug > Start New Instance),
    # then a price request: stopped there, the editor shows net, off and total at the ends of the lines
    key ctrl+p; type_text "Quote.cs"; pause 1.5; key Return; pause 2
    key ctrl+g; type_text "14"; key Return; pause 0.5
    key F9; pause 1
    tree_focus; tree_open Contoso src
    y="$(project_y src Shop.Api)"
    click 165 "$y" 3; pause 1.5
    click 280 $(( y + 219 )); pause 1.2
    debug_shot inline-values-menu
    click 520 $(( y + 219 ))
    for _ in $(seq 1 60); do curl -s -o /dev/null http://localhost:5280/api/products/ && break; sleep 1; done
    curl -s -o /dev/null --max-time 60 "http://localhost:5280/api/prices/Apples?quantity=12" &
    curl_pid=$!
    pause 8
    # The editor without the side bar and the panel, so the values at the ends of the lines fit
    close_panel; key ctrl+b; pause 1
    xdotool mousemove 1000 990; pause 1
    debug_shot inline-values
    shot inline-values 1600x430+0+35
    key ctrl+b
    key shift+F5; pause 3
    kill "$curl_pid" 2>/dev/null || true
    command "Debug: Remove All Breakpoints" 1
    command "View: Close All Editors" 1
    close_panel
    # The side bar back on the Solution Explorer (the debugger showed Run and Debug)
    key ctrl+alt+l; pause 1
) & scene_wait inline-values; fi

if wants configuration-manager-project-platforms; then (
    scene_start configuration-manager-project-platforms
    reset
    # A project's own platforms (#143): Shop.Worker's Platform dropdown with <New...> and <Edit...>, New Project Platform (x64 from
    # Any CPU, Create new solution platforms), Edit Project Platforms after it, and the solution's Edit Platforms... with Create new
    # project platforms. The solution and project files are put back afterwards
    cp "$SOLUTION/Contoso.slnx" "$WORK/Contoso.slnx.orig"
    cp "$SOLUTION/src/Shop.Worker/Shop.Worker.csproj" "$WORK/Shop.Worker.csproj.orig"
    command "Configuration Manager..." 4
    close_panel
    debug_shot cm-1
    # Shop.Worker's Platform dropdown (the sixth project row, see gif-configuration-manager): Any CPU, <New...>, <Edit...>
    click 1317 435; pause 1
    xdotool mousemove 1000 900; pause 1
    shot configuration-manager-project-platform 1600x600+0+0
    # <New...> with the keys (the list is open on Any CPU): New Project Platform
    key Down; key Return; pause 1.5
    xdotool mousemove 1000 990; pause 0.5
    debug_shot cm-2
    shot configuration-manager-new-project-platform 1600x760+0+0
    # OK (the dialog below the grid): the project file gets x64 and the solution the platform x64, so the Active solution
    # platform dropdown appears and the grid moves down a row
    click 958 712; pause 3
    debug_shot cm-3
    # The dropdown again (Any CPU, x64, <New...>, <Edit...>): <Edit...> opens Edit Project Platforms
    click 1317 469; pause 1
    key Down; key Down; key Down; key Return; pause 1.5
    xdotool mousemove 1000 990; pause 0.5
    debug_shot cm-4
    shot configuration-manager-edit-project-platforms 1600x760+0+0
    # Close
    click 1031 715; pause 1
    # The solution's Edit Platforms...: the list with Copy settings from and Create new project platforms
    click 720 211; pause 1.5
    xdotool mousemove 1000 990; pause 0.5
    debug_shot cm-5
    shot configuration-manager-edit-platforms 1600x480+0+0
    command "View: Close All Editors" 1
    cp "$WORK/Contoso.slnx.orig" "$SOLUTION/Contoso.slnx"
    cp "$WORK/Shop.Worker.csproj.orig" "$SOLUTION/src/Shop.Worker/Shop.Worker.csproj"
    sleep 3
) & scene_wait configuration-manager-project-platforms; fi

if wants publish-azure; then (
    scene_start publish-azure
    reset
    # Publish..., New profile, Target: Azure App Service against the stand-in for Azure (see the setup before VS Code starts):
    # signed in through az, the subscription's Linux apps by resource group, the App list open. Finish writes the profile and
    # Publish builds and zip-deploys it: "Published to https://contoso-shop.azurewebsites.net." The profile is deleted afterwards
    profiles="$SOLUTION/src/Shop.Web/Properties/PublishProfiles"
    shop_web_menu 503
    wait_editor publish-azure || exit 1
    pause 5
    close_panel
    # Target (the tab starts on Publish to a folder when the project has no profile): Azure App Service, the third entry
    click 1118 137; pause 1
    click 722 209; pause 2
    # The sign-in and the apps
    sleep 8
    debug_shot azure-1
    # The App list open
    click 1118 376; pause 1
    xdotool mousemove 1000 990; pause 0.5
    shot publish-azure 1600x600+0+0
    key Escape; pause 0.5
    debug_shot azure-2
    # Finish (below the form, at the right): the profile is written and selected with its summary
    click 1546 456; pause 4
    debug_shot azure-3
    # Publish: dotnet publish into a temporary folder, the zip to the stand-in's Kudu
    click 766 137; pause 2
    for _ in $(seq 180); do [ -s "$WORK/fake-azure.deployed" ] && break; sleep 1; done
    sleep 3
    debug_shot azure-4
    # VS Code's question before it opens the site (LaunchSiteAfterPublish): Cancel
    key Escape; pause 1
    command "Notifications: Clear All Notifications" 1
    # The publish's terminal (dotnet publish) is done: closed, it no longer covers the profile's summary
    command "Terminal: Kill All Terminals" 2
    close_panel
    xdotool mousemove 1000 990; pause 1
    debug_shot azure-5
    shot publish-azure-published 1600x520+0+0
    command "View: Close All Editors" 1
    command "Terminal: Kill All Terminals" 2
    rm -f "$profiles"/*Zip\ Deploy.pubxml
) & scene_wait publish-azure; fi

if wants openapi; then (
    scene_start openapi
    # Shop.Web gets an OpenAPI reference to the catalog of Shop.Api, served on Shop.Api's port by a stand-in (its document in the
    # work folder): the form, then Connected Services with the reference and its menu. The project file is put back, OpenAPIs
    # deleted and the packages restored afterwards
    cp "$SOLUTION/src/Shop.Web/Shop.Web.csproj" "$WORK/Shop.Web.csproj.orig"
    mkdir -p "$WORK/openapi-site/openapi"
    cat > "$WORK/openapi-site/openapi/catalog.json" <<'JSON'
{
  "openapi": "3.0.1",
  "info": { "title": "Shop.Api | catalog", "version": "1.0.0" },
  "paths": {
    "/api/products": {
      "get": { "tags": ["Products"], "operationId": "GetProducts",
        "responses": { "200": { "description": "OK", "content": { "application/json": { "schema": { "type": "array", "items": { "$ref": "#/components/schemas/Product" } } } } } } }
    },
    "/api/prices/{product}": {
      "get": { "tags": ["Prices"], "operationId": "GetPrice",
        "parameters": [
          { "name": "product", "in": "path", "required": true, "schema": { "type": "string" } },
          { "name": "quantity", "in": "query", "schema": { "type": "integer", "format": "int32", "default": 1 } }
        ],
        "responses": { "200": { "description": "OK", "content": { "application/json": { "schema": { "$ref": "#/components/schemas/Quote" } } } } } }
    }
  },
  "components": {
    "schemas": {
      "Product": { "type": "object", "properties": { "name": { "type": "string" }, "price": { "type": "number", "format": "double" } } },
      "Quote": { "type": "object", "properties": { "net": { "type": "number", "format": "double" }, "discount": { "type": "number", "format": "double" }, "total": { "type": "number", "format": "double" } } }
    }
  }
}
JSON
    python3 -m http.server 5280 --bind 127.0.0.1 --directory "$WORK/openapi-site" >/dev/null 2>&1 &
    server=$!
    reset
    command "Notifications: Clear All Notifications" 1
    tree_focus; tree_open Contoso src
    y="$(shop_web_y)"
    # Add > Service Reference... (see gif-grpc), then OpenAPI in the list of kinds
    click 165 "$y" 3; pause 1.5; click 280 $(( y + 77 )); pause 1.2; click 520 $(( y + 77 + 6 * 24 + 11 ))
    xdotool mousemove 1000 600; pause 1.5
    type_text "OpenAPI"; pause 0.8; key Return
    wait_editor openapi || { kill "$server"; exit 1; }
    pause 4
    close_panel
    debug_shot openapi-1
    # The URL field has the focus; the namespace starts as the project's
    click 1000 202
    type_text "http://localhost:5280/openapi/catalog.json"; pause 0.5
    click 1000 282; key ctrl+a; type_text "Shop.Web.Catalog"
    click 1000 340; type_text "CatalogClient"; pause 1
    xdotool mousemove 1000 990; pause 0.5
    debug_shot openapi-2
    shot openapi-add 1600x540+0+0
    # Finish: the document is downloaded into OpenAPIs, the item and NSwag's packages are added (restore: left to wait for)
    click 1546 505
    for _ in $(seq 180); do grep -q 'NSwag.ApiDescription.Client' "$SOLUTION/src/Shop.Web/Shop.Web.csproj" && break; sleep 1; done
    sleep 15
    command "View: Close All Editors" 1
    command "Notifications: Clear All Notifications" 1
    close_panel
    debug_shot openapi-3
    # Shop.Web open: Connected Services is its first row, catalog.json (OpenAPI) the first row in it; its menu
    click 200 "$y"; key Right; pause 1.5
    click 200 $(( y + 20 )); key Right; pause 1.5
    click 200 $(( y + 40 )); pause 1
    # (at the right end of the row: the menu opens beside the name, not over it)
    click 400 $(( y + 40 )) 3; pause 1.5
    debug_shot openapi-4
    shot openapi-connected-services 1600x600+0+0
    key Escape
    kill "$server" 2>/dev/null || true
    cp "$WORK/Shop.Web.csproj.orig" "$SOLUTION/src/Shop.Web/Shop.Web.csproj"
    rm -rf "$SOLUTION/src/Shop.Web/OpenAPIs"
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    sleep 5
) & scene_wait openapi; fi

if wants nuget-local-folder; then (
    scene_start nuget-local-folder
    # A folder of packages as a source: three Contoso packages (icon, README) packed into the work copy's packages/, named by a
    # nuget.config next to the solution (<clear />: only nuget.org and the folder, nothing of this machine's NuGet config shows),
    # the Sources tab on (shinobi.nuget.packageSources in the workspace settings). Shop.Web's manager on Browse with the folder
    # chosen, then the Sources tab with Browse.... All of it is deleted afterwards
    pkgsrc="$WORK/nuget-packages-src"
    mkdir -p "$pkgsrc" "$SOLUTION/packages"
    pack_one() {
        local id="$1" version="$2" letter="$3" colour="$4" description="$5" dir="$pkgsrc/$1"
        mkdir -p "$dir"
        magick -size 128x128 xc:none -fill "$colour" -draw 'roundrectangle 0,0 127,127 22,22' -fill white -font DejaVu-Sans-Bold -pointsize 76 \
            -gravity center -annotate +0+4 "$letter" "$dir/icon.png"
        printf '# %s\n\n%s\n\n## Usage\n\n```csharp\nservices.Add%s();\n```\n' "$id" "$description" "${id#Contoso.}" > "$dir/README.md"
        cat > "$dir/$id.csproj" <<XML
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <PackageId>$id</PackageId>
    <Version>$version</Version>
    <Authors>Contoso Platform Team</Authors>
    <Description>$description</Description>
    <PackageTags>contoso internal</PackageTags>
    <PackageIcon>icon.png</PackageIcon>
    <PackageReadmeFile>README.md</PackageReadmeFile>
  </PropertyGroup>
  <ItemGroup>
    <None Include="icon.png" Pack="true" PackagePath="\\" />
    <None Include="README.md" Pack="true" PackagePath="\\" />
  </ItemGroup>
</Project>
XML
        echo "namespace ${id}; public static class Marker { }" > "$dir/Marker.cs"
        (cd "$dir" && dotnet pack -c Release -nologo -v q -o "$SOLUTION/packages" >/dev/null)
    }
    pack_one Contoso.Pricing 2.0.0 P '#2f6fdf' 'Price rules, bulk discounts and currency rounding shared by the Contoso shop services.'
    pack_one Contoso.Pricing 2.1.0 P '#2f6fdf' 'Price rules, bulk discounts and currency rounding shared by the Contoso shop services.'
    pack_one Contoso.Telemetry 1.4.2 T '#1f9d6b' 'OpenTelemetry setup and log enrichment for the Contoso services.'
    pack_one Contoso.Testing.Fakes 1.0.0 F '#c7622a' 'Test data builders and in-memory fakes for the Contoso domain types.'
    cat > "$SOLUTION/nuget.config" <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />
    <add key="Contoso Packages" value="packages" />
  </packageSources>
</configuration>
XML
    printf '{\n  "shinobi.nuget.packageSources": true\n}\n' > "$SOLUTION/.vscode/settings.json"
    sleep 3
    reset
    shop_web_menu 254
    wait_editor nuget-local-folder || exit 1
    pause 12
    close_panel
    # Browse, Package source: the folder (the last entry: All, nuget.org, Contoso Packages)
    click 519 88; pause 3
    click 655 160; pause 1; key End; key Return; pause 2
    # The search (an empty one lists nothing): Contoso
    click 1000 126; type_text "Contoso"; key Return; pause 6
    debug_shot nuget-folder-1
    # The first package (Contoso.Pricing): its details from the package
    click 700 240; pause 4
    xdotool mousemove 1000 990; pause 0.5
    debug_shot nuget-folder-2
    shot nuget-local-folder
    # The Sources tab: the sources with the file that adds each, Add with Browse... for a folder
    click 772 88; pause 4
    xdotool mousemove 1000 990; pause 0.5
    debug_shot nuget-folder-3
    shot nuget-sources 1600x340+0+0
    command "View: Close All Editors" 1
    rm -f "$SOLUTION/nuget.config" "$SOLUTION/.vscode/settings.json"
    rm -rf "$SOLUTION/packages"
    (cd "$SOLUTION" && dotnet restore Contoso.slnx -v q -nologo >/dev/null)
    sleep 3
) & scene_wait nuget-local-folder; fi

if wants file-properties; then (
    scene_start file-properties
    reset
    # F4 on Labels.resx (Shop.Web/Resources): the Properties tab with its Build Action, Custom Tool and the read-only names
    tree_focus; tree_open Contoso src Shop.Web Resources
    tree_select "Labels.resx"
    debug_shot file-properties-tree
    key F4
    wait_editor file-properties || exit 1
    pause 6
    close_panel
    xdotool mousemove 1000 990; pause 0.5
    debug_shot file-properties
    shot file-properties 1600x720+0+0
    command "View: Close All Editors" 1
) & scene_wait file-properties; fi

if wants exception-settings; then (
    scene_start exception-settings
    reset
    # The Exception Settings window (Ctrl+Alt+E): the search narrowed to "Argument"
    command ".NET: Exception Settings" 3
    wait_editor exception-settings || exit 1
    pause 4
    close_panel
    debug_shot exception-settings-1
    # Search (below the window's notes): Argument; System.ArgumentNullException (the second type left) ticked
    click 800 267; type_text "Argument"; pause 2
    click 563 370; pause 1
    debug_shot exception-settings-2
    xdotool mousemove 1000 990; pause 0.5
    shot exception-settings 1600x600+0+0
    # (unticked again: the choice is the workspace's, a later debugging scene would stop on it)
    click 563 370; pause 1
    command "View: Close All Editors" 1
) & scene_wait exception-settings; fi

if wants service-reference-config; then (
    scene_start service-reference-config
    # A WCF reference as Visual Studio makes it (Connected Services/CatalogService: ConnectedService.json and the WSDL of the
    # fixture of check-service-reference-config) in Shop.Web of the work copy; its menu > Configure Service Reference...: the tab
    # with the stored address, namespace and options. Deleted afterwards
    ref="$SOLUTION/src/Shop.Web/Connected Services/CatalogService"
    mkdir -p "$ref"
    cp "$REPO/src/__fixtures__/service-reference-config/Client/Connected Services/Catalog/Catalog.wsdl" "$ref/"
    cat > "$ref/ConnectedService.json" <<'JSON'
{
  "ProviderId": "Microsoft.VisualStudio.ConnectedService.Wcf",
  "Version": "15.0.40203.910",
  "GettingStartedDocument": {
    "Uri": "https://go.microsoft.com/fwlink/?linkid=858517"
  },
  "ExtendedData": {
    "inputs": [
      "https://catalog.contoso.com/CatalogService.svc?wsdl"
    ],
    "collectionTypes": [
      "System.Collections.Generic.List`1",
      "System.Collections.Generic.Dictionary`2"
    ],
    "namespaceMappings": [
      "*, Shop.Web.CatalogService"
    ],
    "outputFile": "Reference.cs",
    "targetFramework": "net10.0",
    "typeReuseMode": "All"
  }
}
JSON
    sleep 3
    reset
    tree_focus; tree_open Contoso src Shop.Web "Connected Services"
    # Shop.Web's rows: Dependencies, Properties, wwwroot, Connected Services, and in it CatalogService (five rows below Shop.Web)
    y=$(( $(shop_web_y) + 100 ))
    click 200 "$y"; pause 1
    click 400 "$y" 3; pause 1.5
    debug_shot service-reference-config-menu
    # Configure Service Reference... (the menu's third entry: Add, Update Service Reference, Configure Service Reference...)
    click 520 $(( y + 66 )); pause 1
    wait_editor service-reference-config || exit 1
    pause 5
    close_panel
    xdotool mousemove 1000 990; pause 0.5
    debug_shot service-reference-config
    shot service-reference-config 1600x700+0+0
    command "View: Close All Editors" 1
    rm -rf "$SOLUTION/src/Shop.Web/Connected Services"
    sleep 3
) & scene_wait service-reference-config; fi

if wants error-list-status-bar; then (
    scene_start error-list-status-bar
    reset
    # The Error List's entry in the status bar (after Problems' counter) with its tooltip: the build's warnings of the sample
    tree_focus; tree_open Contoso src
    xdotool mousemove 1000 600; pause 1
    debug_shot error-list-status-bar-1
    xdotool mousemove 145 989; pause 3
    debug_shot error-list-status-bar
    shot error-list-status-bar 760x200+0+800
    xdotool mousemove 1000 600
) & scene_wait error-list-status-bar; fi

if wants scaffolding-more; then (
    scene_start scaffolding-more
    # The scaffolders of 1.7 in Shop.Web's list: with a Views folder (MVC: Razor View - Empty, Razor View) and AddRazorComponents
    # in Program.cs (Blazor: Razor Component, Razor Components using Entity Framework) the list has every category, as Visual
    # Studio's for such a project; then the page of API with read/write endpoints. Both put back afterwards
    web="$SOLUTION/src/Shop.Web"
    cp "$web/Program.cs" "$WORK/Program.cs.orig"
    mkdir -p "$web/Views/Home"
    printf '<h1>Home</h1>\n' > "$web/Views/Home/Index.cshtml"
    sed -i '0,/^var app = builder.Build();/s//builder.Services.AddRazorComponents();\n&/' "$web/Program.cs"
    sleep 3
    reset
    tree_focus; tree_open Contoso src
    y="$(shop_web_y)"
    click 165 "$y" 3; pause 1.5
    click 280 $(( y + 77 )); pause 1.2
    click 520 $(( y + 77 + 3 * 24 ))
    if wait_editor scaffolding-more; then
        pause 5
        close_panel
        # Razor Component selected (the thirteenth row): its description at the right
        click 660 509; pause 1
        xdotool mousemove 1000 990; pause 0.5
        debug_shot scaffolding-more-list
        shot scaffolding-list 1600x720+0+0
        # API with read/write endpoints: the ninth (rows 28 px apart from 173; Razor View - Empty and Razor View are in the list),
        # Model class Customer (the third, as in the scaffolding scene)
        click 660 397; pause 1
        # Add (below the list, at the right) opens its page
        click 1552 692; pause 5
        click 1118 137; pause 1.5
        debug_shot scaffolding-more-models
        click 760 $(( 163 + 2 * 22 )); pause 1.5
        debug_shot scaffolding-more-endpoints
        xdotool mousemove 1000 990; pause 0.5
        shot scaffolding-api-endpoints 1600x560+0+0
    fi
    command "View: Close All Editors" 1
    cp "$WORK/Program.cs.orig" "$web/Program.cs"
    rm -rf "$web/Views"
    sleep 3
) & scene_wait scaffolding-more; fi

if wants ef-reverse-engineer; then (
    scene_start ef-reverse-engineer
    # Entity Framework > Reverse Engineer... on Shop.Core with a SQLite database of the work copy (shop.db: Customers, Orders,
    # Products, AuditLog and the view BigOrders, made with node:sqlite as check-ef-reverse-engineer does): the wizard's three
    # pages, connection, objects (efcpt installed for the repository through the question), options; then Cancel. Needs nuget.org
    keep_copy "$SOLUTION/.config/dotnet-tools.json" "$WORK/dotnet-tools.json.orig"
    node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1]);
db.exec(`CREATE TABLE Customers (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, Email TEXT);
CREATE TABLE Orders (Id INTEGER PRIMARY KEY, CustomerId INTEGER NOT NULL REFERENCES Customers(Id), Total REAL NOT NULL);
CREATE TABLE Products (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, Price REAL NOT NULL);
CREATE TABLE AuditLog (Id INTEGER PRIMARY KEY, Text TEXT);
CREATE VIEW BigOrders AS SELECT Id, Total FROM Orders WHERE Total > 100;`);
db.close();' "$SOLUTION/shop.db"
    reset
    tree_focus; tree_open Contoso src
    y="$(project_y src Shop.Core)"
    # Entity Framework (265 px below a class library's row), Reverse Engineer... its first entry
    click 165 "$y" 3; pause 1.5
    debug_shot ef-reverse-engineer-menu
    click 260 $(( y + 265 )); pause 1.5
    debug_shot ef-reverse-engineer-submenu
    click 560 $(( y + 265 )); pause 2
    wait_editor ef-reverse-engineer || exit 1
    pause 5
    close_panel
    debug_shot ef-reverse-engineer-1
    # Database provider (SQL Server, SQLite, PostgreSQL): SQLite; the connection string
    click 1118 168; pause 1
    debug_shot ef-reverse-engineer-providers
    click 700 216; pause 1.5
    click 1000 202; type_text "Data Source=$SOLUTION/shop.db"; pause 1
    xdotool mousemove 1000 990; pause 0.5
    debug_shot ef-reverse-engineer-connection
    shot ef-reverse-engineer-connection 1600x520+0+0
    # Next (at the right, below the connection's note): the question to install efcpt (for this repository, the first button),
    # then the objects
    click 1550 266; pause 3
    debug_shot ef-reverse-engineer-question
    # (Install Globally, Cancel, Install for this Repository: the default, at the right)
    key Return
    for _ in $(seq 180); do grep -qi 'efcorepowertools' "$SOLUTION/.config/dotnet-tools.json" 2>/dev/null && break; sleep 1; done
    pause 15
    debug_shot ef-reverse-engineer-objects-1
    # AuditLog unticked (the first table): 4 of 5 selected
    click 506 228; pause 1
    xdotool mousemove 1000 990; pause 0.5
    shot ef-reverse-engineer-objects 1600x700+0+0
    # Next: the options
    click 1550 665; pause 3
    xdotool mousemove 1000 990; pause 0.5
    debug_shot ef-reverse-engineer-options
    shot ef-reverse-engineer-options 1600x700+0+0
    key Escape
    command "View: Close All Editors" 1
    put_back "$SOLUTION/.config/dotnet-tools.json" "$WORK/dotnet-tools.json.orig"
    rm -f "$SOLUTION/shop.db" "$SOLUTION/src/Shop.Core/efpt.config.json"
) & scene_wait ef-reverse-engineer; fi

# --- the website's images (site/assets/images): zoomed crops of the part that matters, at full size ------------------
# Each scene: SHOT_DIR points shot and record_stop at the website's folder; crops are WxH+X+Y of the 1600x1000 screen

if wants site-hero; then (
    scene_start site-hero
    SHOT_DIR="$SITE_OUT"
    reset
    key ctrl+p; type_text "Order.cs"; pause 1.5; key Return; pause 3
    tree_focus; tree_open Contoso src
    xdotool mousemove 1000 600; pause 1.5
    # Shop.Web's menu, opened right of the name so the tree stays readable; the pointer rests on Manage NuGet Packages...
    click 420 "$(shop_web_y)" 3; pause 1.5
    xdotool mousemove 560 530; pause 1
    debug_shot site-hero
    shot hero 1130x964+48+36
    key Escape
    command "View: Close All Editors" 1
    unset SHOT_DIR
) & scene_wait site-hero; fi

if wants site-solution; then (
    scene_start site-solution
    SHOT_DIR="$SITE_OUT"
    reset
    # The solution filter of the solution-filter scene: Shop.Core and Shop.Web of the nine projects
    cat > "$SOLUTION/Shop.slnf" <<'JSON'
{
  "solution": {
    "path": "Contoso.slnx",
    "projects": [
      "src\\Shop.Core\\Shop.Core.csproj",
      "src\\Shop.Web\\Shop.Web.csproj"
    ]
  }
}
JSON
    command ".NET: Open Solution..." 2
    type_text "Shop.slnf"; pause 1; key Return; pause 6
    tree_focus
    tree_open Contoso src
    click 400 "$TREE_TOP" 3; pause 2
    # the pointer on Show Unloaded Projects
    xdotool mousemove 500 423; pause 1
    debug_shot site-solution
    shot solution 700x720+40+40
    key Escape
    command ".NET: Open Solution..." 2
    type_text "Contoso.slnx"; pause 1; key Return; pause 6
    rm -f "$SOLUTION/Shop.slnf"
    unset SHOT_DIR
) & scene_wait site-solution; fi

if wants site-nuget; then (
    scene_start site-nuget
    SHOT_DIR="$SITE_OUT"
    reset
    command "Open NuGet Package Manager for Solution" 20
    close_panel
    # Updates, filtered to NUnit: its three packages (NUnit, NUnit.Analyzers, NUnit3TestAdapter), the first selected, its
    # version picker open
    click 688 88; pause 8
    click 1000 126; type_text "NUnit"; pause 4
    click 700 240; pause 5
    click 1300 636; pause 2
    xdotool mousemove 1000 990; pause 0.5
    debug_shot site-nuget
    shot nuget 1092x720+488+70
    key Escape
    command "View: Close All Editors" 1
    unset SHOT_DIR
) & scene_wait site-nuget; fi

if wants site-csproj; then (
    scene_start site-csproj
    SHOT_DIR="$SITE_OUT"
    # An old Serilog in Shop.Core.csproj of the work copy (put back afterwards); the hover, then Ctrl+.
    cp "$SOLUTION/src/Shop.Core/Shop.Core.csproj" "$WORK/Shop.Core.csproj.orig"
    sed -i '0,/<ItemGroup>/s//<ItemGroup>\n    <PackageReference Include="Serilog" Version="4.1.0" \/>/' "$SOLUTION/src/Shop.Core/Shop.Core.csproj"
    sleep 3
    reset
    key ctrl+p; type_text "Shop.Core.csproj"; pause 1.5; key Return
    pause 10
    close_panel; pause 1
    click 1000 600
    key ctrl+g; type_text "10:50"; key Return; pause 1
    xdotool mousemove 1000 700; pause 1
    record_start
    pause 1.5
    xdotool mousemove 960 272; pause 0.3; xdotool mousemove 975 272; pause 4
    xdotool mousemove 1000 700; pause 1
    key ctrl+period; pause 4
    record_stop csproj 990x400+470+60
    key Escape
    command "View: Close All Editors" 1
    cp "$WORK/Shop.Core.csproj.orig" "$SOLUTION/src/Shop.Core/Shop.Core.csproj"
    sleep 3
    unset SHOT_DIR
) & scene_wait site-csproj; fi

if wants site-refactor; then (
    scene_start site-refactor
    SHOT_DIR="$SITE_OUT"
    # The steps of gif-change-signature, cropped to the editor
    reset
    key ctrl+p; type_text "PriceCalculator.cs"; pause 1.5; key Return; pause 2
    pause 25
    key ctrl+g; type_text "5:20"; key Return; pause 1
    xdotool mousemove 1000 900
    record_start
    pause 1
    key ctrl+period; pause 2.5
    key Down; pause 1.2; key Return; pause 4
    key shift+Tab; pause 1.2
    key space; pause 2.5
    key Tab; pause 0.6; key Tab; pause 1.5
    key Return; pause 5
    key ctrl+p; type_text "Worker.cs"; pause 1.5; key Return; pause 2
    key ctrl+g; type_text "14:30"; key Return; pause 3
    record_stop refactor 1020x525+470+35
    command "View: Close All Editors" 1
    cp "$REPO/scripts/screenshots/sample/src/Shop.Core/Pricing/PriceCalculator.cs" "$SOLUTION/src/Shop.Core/Pricing/PriceCalculator.cs"
    cp "$REPO/scripts/screenshots/sample/src/Shop.Worker/Worker.cs" "$SOLUTION/src/Shop.Worker/Worker.cs"
    sleep 3
    unset SHOT_DIR
) & scene_wait site-refactor; fi

if wants site-startup; then (
    scene_start site-startup
    SHOT_DIR="$SITE_OUT"
    reset
    # Multiple startup projects, Start for Shop.Web and Shop.Worker; not applied (nothing written)
    # (rows: Shop.Api 402, Shop.Core 436, Shop.Generators 470, Shop.Storefront 504, Shop.Web 538, Shop.Worker 572; a dropdown's Start is 44-48 px below it)
    command "Configure Startup Projects..." 4
    click 502 195; pause 1.5
    debug_shot startup-projects-table
    click 965 538; pause 1; click 900 582; pause 1
    click 965 572; pause 1; click 900 620; pause 1
    xdotool mousemove 1000 900; pause 1
    debug_shot site-startup
    shot startup 860x565+485+82
    click 1300 52
    command "View: Close All Editors" 1
    unset SHOT_DIR
) & scene_wait site-startup; fi

if wants site-properties; then (
    scene_start site-properties
    SHOT_DIR="$SITE_OUT"
    # LangVersion from a Directory.Build.props (Inherited) and a post-build event in Shop.Web.csproj; both put back
    cat > "$SOLUTION/Directory.Build.props" <<'XML'
<Project>
  <PropertyGroup>
    <LangVersion>latest</LangVersion>
  </PropertyGroup>
</Project>
XML
    cp "$SOLUTION/src/Shop.Web/Shop.Web.csproj" "$WORK/Shop.Web.csproj.orig"
    sed -i '$d' "$SOLUTION/src/Shop.Web/Shop.Web.csproj"
    cat >> "$SOLUTION/src/Shop.Web/Shop.Web.csproj" <<'XML'
  <Target Name="PostBuild" AfterTargets="PostBuildEvent">
    <Exec Command="mkdir -p &quot;$(SolutionDir)artifacts&quot;&#xD;&#xA;cp &quot;$(TargetPath)&quot; &quot;$(SolutionDir)artifacts/&quot;" />
  </Target>

</Project>
XML
    sleep 4
    reset
    tree_focus
    tree_open Contoso src
    tree_select Shop.Web; key alt+Return; pause 6
    close_panel
    click 520 162; pause 3
    xdotool mousemove 1000 990; pause 0.5
    debug_shot site-properties
    shot properties 915x520+675+412
    command "View: Close All Editors" 1
    rm -f "$SOLUTION/Directory.Build.props"
    cp "$WORK/Shop.Web.csproj.orig" "$SOLUTION/src/Shop.Web/Shop.Web.csproj"
    sleep 3
    unset SHOT_DIR
) & scene_wait site-properties; fi

if wants site-hotreload; then (
    scene_start site-hotreload
    SHOT_DIR="$SITE_OUT"
    reset
    # Start with dotnet watch (Hot Reload) on Shop.Web (dotnet watch in the "Shop.Web (watch)" terminal), the page in Firefox (its own
    # profile in the work folder, no session D-Bus), an edit of Index.cshtml saved, the page reloaded: the app was not
    # restarted; the page refreshes by itself (dotnet watch's browser refresh)
    cp "$SOLUTION/src/Shop.Web/Pages/Index.cshtml" "$WORK/Index.cshtml.orig"
    # The page's client libraries (Bootstrap, jQuery: wwwroot/lib, 9.5 MB, which the Razor Pages template brings and sample/
    # leaves out) from the SDK's own template, for the work copy only (removed afterwards); without them the page is unstyled
    (cd "$WORK" && dotnet new webapp -o webapp-template --no-restore >/dev/null)
    cp -r "$WORK/webapp-template/wwwroot/lib" "$SOLUTION/src/Shop.Web/wwwroot/"
    key ctrl+p; type_text "Index.cshtml"; pause 1.5; key Return; pause 2
    tree_focus; tree_open Contoso src
    # Debug > Start with dotnet watch (Hot Reload): fixed positions (since 1.5, with the Add submenu, the menu opens at the row:
    # Debug at 495, its third entry 49 px lower)
    click 165 "$(shop_web_y)" 3; pause 1.5
    click 280 495; pause 1.5; debug_shot site-hotreload-menu
    click 560 544; xdotool mousemove 1000 400; pause 18
    mkdir -p "$WORK/firefox"
    cat > "$WORK/firefox/user.js" <<'JS'
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("startup.homepage_welcome_url", "");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("datareporting.policy.dataSubmissionPolicyBypassNotification", true);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.toolbars.bookmarks.visibility", "never");
user_pref("browser.translations.automaticallyPopup", false);
JS
    "${NO_DESKTOP[@]}" MOZ_ENABLE_WAYLAND=0 WAYLAND_DISPLAY= firefox --no-remote --new-instance --profile "$WORK/firefox" \
        --width 630 --height 420 http://localhost:5184 >"$WORK/firefox.log" 2>&1 &
    FIREFOX_PID=$!
    pause 12
    xdotool windowmove "$(xdotool search --onlyvisible --class firefox | tail -1)" 960 60
    pause 1
    xdotool windowfocus "$WINDOW"; click 700 300
    record_start
    pause 2
    # line 8 is <h1 class="display-4">@Texts.Get("Welcome...")</h1> (the heading comes from Texts.resx since 1.5): the edit goes
    # in front of @Texts, 22 characters after the line's first, where the editor shows it left of the browser
    key ctrl+g; type_text "8"; key Return; key Home
    key $(printf "Right %.0s" $(seq 22))
    # saved: dotnet watch applies the change and refreshes the page in the browser by itself
    type_text "Hot Reload: "; key ctrl+s; pause 7
    record_stop hotreload 1130x935+470+40
    kill "$FIREFOX_PID" 2>/dev/null || true; FIREFOX_PID=""
    xdotool windowfocus "$WINDOW"; click 1000 300
    command "Terminal: Kill the Active Terminal Instance" 5
    cp "$WORK/Index.cshtml.orig" "$SOLUTION/src/Shop.Web/Pages/Index.cshtml"
    rm -rf "$SOLUTION/src/Shop.Web/wwwroot/lib" "$WORK/webapp-template"
    for _ in 1 2 3 4 5 6 7 8 9 10; do pgrep -f "[d]otnet-watch|Shop[.]Web/bin" >/dev/null || break; sleep 1; done
    command "View: Close All Editors" 1
    unset SHOT_DIR
) & scene_wait site-hotreload; fi

if wants site-tests; then (
    scene_start site-tests
    SHOT_DIR="$SITE_OUT"
    reset
    # A first run fills the tree (7 of the sample's 17 tests fail on purpose); then only Shop.Core.Tests > Orders >
    # OrderTests is open, which has one failure, FailsOnPurpose, with its file in the editor
    command "Testing: Focus on Test Explorer View" 3
    command "Test: Run All Tests" 30
    command "Test: Collapse All" 1
    xdotool mousemove 250 400; pause 1
    # rows after Collapse All: 142 NUnitTests, 164 Tests, 186 XUnit2Tests; Tests opens to Catalog, Orders, Pricing
    click 200 164; pause 1.5
    click 200 208; pause 1.5
    click 200 230; pause 1.5
    key ctrl+p; type_text "Shop.Core.Tests/Orders/OrderTests.cs"; pause 1.5; key Return; pause 3
    xdotool mousemove 1000 900; pause 1
    debug_shot site-tests-before
    record_start
    pause 1
    # Run Tests in the view's toolbar: the status bar counts and estimates while it runs
    click 342 52; pause 7
    # the failure's message in the editor opens the peek: Expected 2, Actual 1
    click 745 549; pause 4
    record_stop tests 1052x965+48+35
    key Escape
    command "View: Close All Editors" 1
    unset SHOT_DIR
) & scene_wait site-tests; fi

if wants site-coverage; then (
    scene_start site-coverage
    SHOT_DIR="$SITE_OUT"
    reset
    # The code-coverage fixture (as gif-code-coverage): Add, Subtract and Multiply have tests, Divide has none, so its
    # lines are the missed ones. Its comment on Multiply (tested on net10.0 only) is left out of this copy and code lenses
    # are off, so the whole file fits the crop. Then the window goes back to Contoso
    cp -r "$REPO/src/__fixtures__/code-coverage" "$WORK/CoverageSite"
    sed -i '/Tested only on net10.0/d' "$WORK/CoverageSite/Calc/Calculator.cs"
    mkdir -p "$WORK/CoverageSite/.vscode"
    printf '{\n  "editor.codeLens": false\n}\n' > "$WORK/CoverageSite/.vscode/settings.json"
    (cd "$WORK/CoverageSite" && dotnet build Coverage.slnx -v q -nologo >/dev/null)
    open_folder "$WORK/CoverageSite"
    pause 5
    command "Testing: Focus on Test Explorer View" 3
    # (the test projects are listed once MSBuild read them)
    pause 10
    key ctrl+p; type_text "Calculator.cs"; pause 1.5; key Return; pause 3
    close_panel
    # Run Tests with Coverage in the view's toolbar (the fourth button); both frameworks run through dotnet test
    click 394 52; xdotool mousemove 900 990; pause 40
    debug_shot site-coverage-run
    # Test Explorer folded, so the Test Coverage view starts at the top; then a click in the editor, so that no row of the
    # view is focused or selected
    click 100 81; pause 1.5
    click 1000 700; pause 1
    xdotool mousemove 1000 990; pause 1
    debug_shot site-coverage
    shot coverage 1062x620+48+35
    command "View: Close All Editors" 1
    close_panel
    open_folder "$SOLUTION"
    unset SHOT_DIR
) & scene_wait site-coverage; fi

# Last: it moves the window to another folder, the scenes above need Contoso
if wants temporary-solution; then (
    scene_start temporary-solution
    reset
    # A folder with two projects and no solution (Shop.Web references ..\Shop.Core): Visual Studio's temporary solution
    mkdir -p "$WORK/Shop"
    cp -r "$SOLUTION/src/Shop.Core" "$SOLUTION/src/Shop.Web" "$WORK/Shop/"
    "${NO_DESKTOP[@]}" "$CODE" --password-store=basic --user-data-dir="$WORK/profile" --extensions-dir="$WORK/extensions" --reuse-window "$WORK/Shop" >>"$WORK/code.log" 2>&1
    pause 15
    xdotool windowfocus "$WINDOW"
    tree_focus
    tree_open Shop
    # The solution's menu, Save Solution As... at its end
    click 300 "$TREE_TOP" 3
    pause 2
    shot temporary-solution
    key Escape
) & scene_wait temporary-solution; fi

echo "Done: $OUT"
scene_summary
