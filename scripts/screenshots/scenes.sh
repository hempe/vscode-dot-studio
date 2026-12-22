# A time budget per scene for capture.sh (sourced by it; src/test/unit/build/captureScenes.test.ts tests it on its own).
#
# Each scene runs in a subshell in the background, written as
#     if wants <name>; then (
#         scene_start <name>
#         ...
#     ) & scene_wait <name>; fi
# scene_wait waits for it within the scene's budget (minutes, budgets.json next to this file: the scene's entry or "default").
# Over the budget it saves a screenshot of the window (the hook scene_screenshot <file>, if capture.sh defines it), prints the
# scene's last steps (its xtrace, which scene_trace starts), kills the scene with everything it started and goes on with the next
# one. A scene that fails (a command under set -e) is recorded the same way. After every scene the hook scene_done runs (the
# variables a scene sets stay in its subshell: capture.sh finds the window again), after a failed one also scene_recover (if
# defined), which puts the window back for the next scene. scene_summary lists the failed scenes at the end, with the SCENES= to take them again.
#
# SCENE_BUDGET overrides budgets.json: a number of minutes for every scene, or "name=minutes ..." for single scenes.
# SCENE_BUDGETS_FILE names another budgets file, SCENE_TRACE_DIR the folder of the traces (default: a new one in the temp folder).

SCENE_BUDGETS_FILE="${SCENE_BUDGETS_FILE:-$(dirname "${BASH_SOURCE[0]}")/budgets.json}"
SCENE_TRACE_DIR="${SCENE_TRACE_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/capture-traces-XXXX")}"
FAILED_SCENES=()

# The budget of a scene in minutes
scene_budget() {
    local name="$1" entry
    if [[ "${SCENE_BUDGET:-}" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then echo "$SCENE_BUDGET"; return; fi
    for entry in ${SCENE_BUDGET:-}; do
        if [[ "$entry" == "$name="* ]]; then echo "${entry#*=}"; return; fi
    done
    jq -r --arg name "$name" '.[$name] // .default' "$SCENE_BUDGETS_FILE"
}

# In the scene's subshell: its steps (every command, with the line of capture.sh) go to its trace file
scene_trace() {
    exec {SCENE_TRACE_FD}>"$SCENE_TRACE_DIR/$1.trace"
    BASH_XTRACEFD=$SCENE_TRACE_FD
    PS4='+ ${BASH_SOURCE[0]:+${BASH_SOURCE[0]##*/}}:${LINENO}: '
    set -x
}

# A process and all its descendants, the deepest first
scene_kill_tree() {
    local child
    for child in $(pgrep -P "$1" 2>/dev/null); do scene_kill_tree "$child"; done
    kill -KILL "$1" 2>/dev/null || true
}

# The last steps of a scene (its trace without the helpers' pauses)
scene_last_steps() {
    grep -v -E '^\++ [^ ]+: sleep ' "$SCENE_TRACE_DIR/$1.trace" 2>/dev/null | tail -n "${2:-5}" | sed 's/^/      /'
}

# Waits for the scene just started in the background ($!) within its budget
scene_wait() {
    local name="$1" pid=$! budget limit started=$SECONDS rc=0
    budget="$(scene_budget "$name")"
    limit="$(awk -v m="$budget" 'BEGIN { s = int(m * 60 + 0.5); print (s < 1 ? 1 : s) }')"
    while kill -0 "$pid" 2>/dev/null; do
        if (( SECONDS - started >= limit )); then
            echo "  SCENE BUDGET EXCEEDED: $name after $budget min; its last steps:"
            scene_last_steps "$name"
            if declare -F scene_screenshot >/dev/null; then
                local shot="$SCENE_TRACE_DIR/$name-budget.png"
                scene_screenshot "$shot" && echo "      screenshot $shot" || true
            fi
            scene_kill_tree "$pid"
            wait "$pid" 2>/dev/null || true
            FAILED_SCENES+=("$name")
            if declare -F scene_done >/dev/null; then scene_done "$name" || true; fi
            if declare -F scene_recover >/dev/null; then scene_recover "$name" || true; fi
            return 0
        fi
        sleep 1
    done
    wait "$pid" || rc=$?
    if declare -F scene_done >/dev/null; then scene_done "$name" || true; fi
    if (( rc != 0 )); then
        echo "  SCENE FAILED: $name (exit $rc) after $(( SECONDS - started )) s; its last steps:"
        scene_last_steps "$name"
        FAILED_SCENES+=("$name")
        if declare -F scene_recover >/dev/null; then scene_recover "$name" || true; fi
    else
        echo "  ($name: $(( SECONDS - started )) s of $budget min)"
    fi
    return 0
}

# The failed scenes, and the exit status: 1 when a scene failed
scene_summary() {
    if (( ${#FAILED_SCENES[@]} == 0 )); then return 0; fi
    echo "Failed scenes (${#FAILED_SCENES[@]}): ${FAILED_SCENES[*]}"
    echo "Take them again: SCENES=\"${FAILED_SCENES[*]}\" scripts/screenshots/capture.sh"
    echo "Their traces and screenshots: $SCENE_TRACE_DIR"
    return 1
}
