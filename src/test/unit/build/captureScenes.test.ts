/**
 * scripts/screenshots/scenes.sh: the time budget per scene of capture.sh. A scene over its budget gets a screenshot and its last
 * steps printed, is killed with what it started, and the next scene runs; the failed ones are listed at the end.
 */
import { execFile } from 'child_process';
import { existsSync, mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

const screenshots = resolve(__dirname, '../../../../scripts/screenshots');
const scenesSh = join(screenshots, 'scenes.sh');

function bash(script: string, env: Record<string, string> = {}): Promise<{ code: number; out: string; dir: string }> {
    const dir = mkdtempSync(join(tmpdir(), 'capture-scenes-'));
    return new Promise(done => execFile('bash', ['-c', `set -euo pipefail\nsource ${JSON.stringify(scenesSh)}\n${script}`],
        { env: { ...process.env, SCENE_TRACE_DIR: dir, DIR: dir, ...env } },
        (error, stdout, stderr) => done({ code: error ? Number((error as any).code ?? 1) : 0, out: stdout + stderr, dir })));
}

/** A scene written as capture.sh writes them */
const scene = (name: string, body: string) => `if true; then (\n    scene_trace ${name}\n${body}\n) & scene_wait ${name}; fi\n`;

// capture.sh runs on Linux only (Xvfb, xdotool): under Git Bash on Windows CI the budgets came back with their line ends and the slow scene
// was not ended within the test's 30 s (run 51138561664); macOS's bash 3.2 has no `exec {fd}>` (run 51198428820)
(process.platform === 'linux' ? describe : describe.skip)('capture.sh scene budgets (scenes.sh)', () => {
    it('kills a scene over its budget with a screenshot and its last step, runs the next one and lists the failed ones', async () => {
        const { code, out, dir } = await bash(`
scene_screenshot() { echo shot > "$1"; }
scene_recover() { echo "recovered after $1"; }
${scene('slow', '    echo step-one\n    sleep 40 & echo $! > "$DIR/child.pid"; wait')}
${scene('next', '    echo next-ran')}
${scene('broken', '    false\n    echo not-reached')}
scene_summary`, { SCENE_BUDGET: 'slow=0.05' });
        expect(out).toContain('SCENE BUDGET EXCEEDED: slow after 0.05 min');
        // the last step: the command it was waiting on
        expect(out).toMatch(/SCENE BUDGET EXCEEDED[\s\S]*wait/);
        expect(existsSync(join(dir, 'slow-budget.png'))).toBe(true);
        expect(out).toContain('recovered after slow');
        // what the scene started is gone
        const child = Number(readFileSync(join(dir, 'child.pid'), 'utf8'));
        expect(() => process.kill(child, 0)).toThrow();
        expect(out).toContain('next-ran');
        expect(out).toContain('SCENE FAILED: broken (exit 1)');
        expect(out).not.toContain('not-reached');
        expect(out).toContain('Failed scenes (2): slow broken');
        expect(out).toContain('SCENES="slow broken"');
        expect(code).toBe(1);
    }, 30000);

    it('passes when every scene ends within its budget', async () => {
        const { code, out } = await bash(`${scene('quick', '    echo quick-ran')}\nscene_summary`, { SCENE_BUDGET: '1' });
        expect(out).toContain('quick-ran');
        expect(out).not.toContain('Failed scenes');
        expect(code).toBe(0);
    });

    it('takes the budget from SCENE_BUDGET, else the scene\'s entry in budgets.json, else its default', async () => {
        const { out } = await bash(`scene_budget solution-explorer; scene_budget gif-entity-framework; scene_budget not-listed
SCENE_BUDGET=3 scene_budget gif-entity-framework; SCENE_BUDGET="a=0.5 b=2" scene_budget b`);
        const budgets = JSON.parse(readFileSync(join(screenshots, 'budgets.json'), 'utf8'));
        expect(out.trim().split('\n')).toEqual([String(budgets['solution-explorer'] ?? budgets.default), String(budgets['gif-entity-framework']), String(budgets.default), '3', '2']);
    });

    it('capture.sh runs every scene through scene_wait, and budgets.json names only its scenes', () => {
        const capture = readFileSync(join(screenshots, 'capture.sh'), 'utf8');
        const opened = [...capture.matchAll(/^if wants ([\w-]+); then \($/gm)].map(m => m[1]);
        const plain = [...capture.matchAll(/^if wants ([\w-]+); then$/gm)].map(m => m[1]);
        const waited = [...capture.matchAll(/^\) & scene_wait ([\w-]+); fi$/gm)].map(m => m[1]);
        expect(plain).toEqual([]);
        expect(opened.length).toBeGreaterThan(30);
        expect(waited).toEqual(opened);
        const budgets = JSON.parse(readFileSync(join(screenshots, 'budgets.json'), 'utf8'));
        expect(typeof budgets.default).toBe('number');
        expect(Object.keys(budgets).filter(name => name !== 'default' && !opened.includes(name))).toEqual([]);
        expect(capture).toContain('scene_summary');
    });
});
