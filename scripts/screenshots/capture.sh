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
SCENES="${SCENES:-tests project-properties gif-dev-cert gif-code-cleanup gif-change-signature build-events options gif-extract-class gif-extract-superclass gif-extract-interface gif-pull-members-up gif-move-type-to-namespace gif-extract-partial gif-push-members-down gif-use-base-type gif-convert-abstract-class gif-code-coverage}"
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
# and the C# files are as in sample/ again. A scene that went wrong (a menu entry moved, a refactoring that applied
# something else) used to leave an unsaved file and its "Do you want to save" question in every later scene
scene_start() {
    echo "Scene: $1"
    scene_trace "$1"
    key Escape; key Escape
    key ctrl+alt+shift+F12; pause 1
    command "Notifications: Clear All Notifications" 1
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
RUNTIME_EXT="$(ls -d "$HOME"/.vscode-oss/extensions/ms-dotnettools.vscode-dotnet-runtime-* "$HOME"/.vscode/extensions/ms-dotnettools.vscode-dotnet-runtime-* 2>/dev/null | tail -1 || true)"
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

if wants tests; then (
    scene_start tests
    reset
    command "Testing: Focus on Test Explorer View" 3
    command "Test: Run All Tests" 90
    command "Test Results: Focus on Test Results View" 2
    key ctrl+p; type_text "OrderTests.cs"; pause 1.5; key Return; pause 4
    shot tests
) & scene_wait tests; fi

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
    # Code Cleanup is 456 px below the project row (from the menu of a class library: one row above Sync Namespaces)
    click 280 $(( $(project_y src Shop.Core) + 456 )); pause 12
    record_stop code-cleanup
    rm -f "$SOLUTION/src/Shop.Core/Pricing/Rounding.cs"
    command "View: Close All Editors" 1
) & scene_wait gif-code-cleanup; fi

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

# --- the website's images (site/assets/images): zoomed crops of the part that matters, at full size ------------------
# Each scene: SHOT_DIR points shot and record_stop at the website's folder; crops are WxH+X+Y of the 1600x1000 screen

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
echo "Done: $OUT"
scene_summary
