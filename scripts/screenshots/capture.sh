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
SCENES="${SCENES:-gif-dev-cert configuration-manager-project-platforms publish-azure openapi nuget-local-folder file-properties exception-settings service-reference-config error-list-status-bar scaffolding-more ef-reverse-engineer}"
GIF_FPS=8
GIF_WIDTH=960
DISPLAY_NUMBER="${DISPLAY_NUMBER:-97}"
WIDTH=1600
HEIGHT=1000

WORK="$(mktemp -d "${TMPDIR:-/tmp}/shinobi-shots-XXXX")"
export DISPLAY=":$DISPLAY_NUMBER"
XVFB_PID=""
CODE_PID=""
FAKE_AZURE_PID=""
cleanup() {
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
# A file a scene changes, which may not exist: keep_copy <file> <copy> before, put_back <file> <copy> after (no copy: the file is deleted)
keep_copy() { if [ -e "$1" ]; then cp "$1" "$2"; else rm -f "$2"; fi; }
put_back() { if [ -e "$2" ]; then cp "$2" "$1"; else rm -f "$1"; fi; }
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

# The scenes 1.8 added (1.7's features), until the chain carries their images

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

echo "Done: $OUT"
scene_summary
