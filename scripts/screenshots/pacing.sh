# The GIFs' pacing for capture.sh (sourced by it; src/test/unit/build/capturePacing.test.ts tests it on its own).
#
# The helpers of capture.sh (key, type_text, click, pause, the tree and command helpers) used to sleep a fixed time after each
# input, up to about 4 s before the next action of a GIF, which made the GIFs slow to watch. While a recording runs (FFMPEG_PID
# set) `step <seconds>` instead waits until the screen stops changing (the UI is ready: PACE_MIN for it to react, then screen
# grabs PACE_POLL apart until PACE_STABLE in a row are the same) and then PACE_STEP (0.2 s), enough to see what changed; at most
# about the fixed time, when the screen keeps changing (a spinner). Outside a recording (the screenshots) `step` is the fixed
# pause, as before. Pauses longer than PACE_SETTLE_MAX stay fixed in a recording too: they wait for something slow that does not
# show on the screen at once (a build, a restore, the language server). `hold <seconds>` is a pause for the viewer, where the
# result takes a moment to read (a dialog with text): always its full time, measured per scene, not guessed.
# PACE=fixed turns the pacing off (the old timing).

PACE_MIN="${PACE_MIN:-0.3}"
PACE_POLL="${PACE_POLL:-0.1}"
PACE_STABLE="${PACE_STABLE:-3}"
PACE_STEP="${PACE_STEP:-0.2}"
PACE_SETTLE_MAX="${PACE_SETTLE_MAX:-4}"

# A fingerprint of the screen (a small grab; a blinking cursor at that size changes it rarely)
screen_hash() { import -silent -window root -resize 25% -depth 8 rgb:- 2>/dev/null | md5sum | cut -c1-32; }

recording() { [ -n "${FFMPEG_PID:-}" ] && [ "${PACE:-}" != fixed ]; }

# settle <max seconds>: until the screen is unchanged for PACE_STABLE grabs in a row (or the polls of about max seconds are
# done), then PACE_STEP
settle() {
    local polls i prev now same=1
    polls="$(awk -v m="$1" -v min="$PACE_MIN" -v p="$PACE_POLL" -v s="$PACE_STEP" 'BEGIN { n = int((m - min - s) / p); print (n < 1 ? 1 : n) }')"
    sleep "$PACE_MIN"
    prev="$(screen_hash)"
    for (( i = 0; i < polls; i++ )); do
        sleep "$PACE_POLL"
        now="$(screen_hash)"
        if [ "$now" = "$prev" ]; then
            same=$(( same + 1 ))
            (( same >= PACE_STABLE )) && break
        else
            same=1
            prev="$now"
        fi
    done
    sleep "$PACE_STEP"
}

# step <seconds>: after an input, the wait before the next one (see above)
step() {
    if recording && awk -v s="$1" -v max="$PACE_SETTLE_MAX" 'BEGIN { exit !(s <= max) }'; then
        settle "$1"
    else
        sleep "$1"
    fi
}

# hold <seconds>: a pause for the viewer, always its full time
hold() { sleep "$1"; }
