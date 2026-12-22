/**
 * scripts/screenshots/pacing.sh: the GIFs' pacing in capture.sh. While a recording runs, the helpers wait until the screen stops
 * changing and then a short step (PACE_STEP, 0.2 s) instead of fixed pauses of up to 4 s before each action; outside a recording
 * (the screenshots) they keep the fixed pauses. `hold` is a pause for the viewer (a dialog to read), always its full time.
 * Here the screen is a list of fingerprints (`screen_hash` stubbed) and `sleep` only records what it was asked.
 */
import { execFile } from 'child_process';
import { join, resolve } from 'path';

const pacingSh = join(resolve(__dirname, '../../../../scripts/screenshots'), 'pacing.sh');

/** Runs `script` with pacing.sh; the screen shows the fingerprints of `frames` one after another (the last one stays) */
function bash(script: string, frames: string[] = ['a'], env: Record<string, string> = {}): Promise<{ out: string; sleeps: string[]; grabs: number }> {
    const setup = `
set -euo pipefail
source ${JSON.stringify(pacingSh)}
FRAMES=(${frames.join(' ')})
# called in $(...), a subshell: the count of grabs so far is the number of lines in the log
screen_hash() { local n i; n=$(cat "$LOG.grabs" 2>/dev/null | wc -l); i=$(( n < \${#FRAMES[@]} ? n : \${#FRAMES[@]} - 1 )); echo "\${FRAMES[$i]}" >> "$LOG.grabs"; echo "\${FRAMES[$i]}"; }
sleep() { echo "$1" >> "$LOG.sleeps"; }
`;
    const log = `/tmp/capture-pacing-${process.pid}-${Math.random().toString(36).slice(2)}`;
    return new Promise((done, fail) => execFile('bash', ['-c', `${setup}\n${script}\necho "sleeps:$(cat "$LOG.sleeps" 2>/dev/null | tr '\\n' ' ')"\necho "grabs:$(cat "$LOG.grabs" 2>/dev/null | wc -l)"\nrm -f "$LOG.sleeps" "$LOG.grabs"`],
        { env: { ...process.env, LOG: log, ...env } },
        (error, stdout, stderr) => {
            if (error) {
                fail(new Error(stdout + stderr));
                return;
            }
            const sleeps = /sleeps:(.*)/.exec(stdout)?.[1].trim().split(/\s+/).filter(Boolean) ?? [];
            const grabs = Number(/grabs:\s*(\d+)/.exec(stdout)?.[1] ?? 0);
            done({ out: stdout, sleeps, grabs });
        }));
}

const sum = (sleeps: string[]) => sleeps.reduce((total, value) => total + Number(value), 0);

describe('capture.sh GIF pacing (pacing.sh)', () => {
    it('outside a recording: the fixed pause, no screen grabs', async () => {
        const { sleeps, grabs } = await bash('step 0.8; step 2');
        expect(sleeps).toEqual(['0.8', '2']);
        expect(grabs).toBe(0);
    });

    it('while recording: a screen that does not change ends the wait at once, then the short step', async () => {
        const { sleeps } = await bash('FFMPEG_PID=123; step 4', ['a']);
        // the minimum wait for the UI to react, the polls until it is unchanged, the step to see the change
        expect(sum(sleeps)).toBeLessThanOrEqual(0.8);
        expect(sleeps[sleeps.length - 1]).toBe('0.2');
    });

    it('while recording: waits while the screen changes, until it is unchanged', async () => {
        const settledAt = async (frames: string[]) => (await bash('FFMPEG_PID=123; step 4', frames)).grabs;
        expect(await settledAt(['a', 'b', 'c', 'd', 'e', 'e', 'e'])).toBeGreaterThan(await settledAt(['a', 'a', 'a']));
        const { sleeps } = await bash('FFMPEG_PID=123; step 4', ['a', 'b', 'c', 'd', 'e', 'e', 'e', 'e']);
        expect(sum(sleeps)).toBeLessThan(4);
    });

    it('while recording: at most about the fixed time when the screen keeps changing (a spinner)', async () => {
        const frames = Array.from({ length: 200 }, (_, i) => `f${i}`);
        const { sleeps } = await bash('FFMPEG_PID=123; step 1.5', frames);
        expect(sum(sleeps)).toBeGreaterThanOrEqual(1.2);
        expect(sum(sleeps)).toBeLessThanOrEqual(1.5 + 0.2 + 0.05);
    });

    it('long pauses (a build, a restore) stay fixed while recording too: their result does not show on the screen at once', async () => {
        const { sleeps, grabs } = await bash('FFMPEG_PID=123; step 15');
        expect(sleeps).toEqual(['15']);
        expect(grabs).toBe(0);
    });

    it('hold is a pause for the viewer: always its full time', async () => {
        const { sleeps, grabs } = await bash('FFMPEG_PID=123; hold 1.5; FFMPEG_PID=; hold 1');
        expect(sleeps).toEqual(['1.5', '1']);
        expect(grabs).toBe(0);
    });

    it('PACE=fixed turns the pacing off (the old timing)', async () => {
        const { sleeps } = await bash('FFMPEG_PID=123; step 0.8', ['a'], { PACE: 'fixed' });
        expect(sleeps).toEqual(['0.8']);
    });
});
