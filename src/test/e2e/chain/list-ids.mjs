// Prints the step and assertion IDs of the chain's scenario (scenario/*.mjs, side/*.mjs) as JSON: { steps: [...], assertions: [...],
// captures: [{ chapter, step, file }] } (captures: the image each step with `capture` writes; docsImagesCaptured.test.ts checks them).
// The assertions include the runner's own `<step>/run` (the step ran through within its budget) and, for a step with `capture`,
// `<step>/pose` and `<step>/capture`. An empty or missing folder prints none. src/test/unit/build/e2eAssertionCoverage.test.ts checks the `step:`
// targets of coverage/*.json against it. `node list-ids.mjs [dir]` (default: this folder, or CHAIN_SCENARIO_DIR).
// Chapter modules are imported here without VS Code: they reach Playwright and lib.mjs through `ctx`, not by a top-level import.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScenario } from './runner/scenario.mjs';

/** The step and assertion IDs of the scenario below `dir` */
export async function listIds(dir) {
    const steps = [];
    const assertions = [];
    const captures = [];
    for (const chapter of await loadScenario(dir)) {
        for (const step of chapter.steps) {
            steps.push(step.id);
            assertions.push(`${step.id}/run`, ...(step.expect ?? []).map(e => e.id));
            if (step.capture) {
                assertions.push(`${step.id}/pose`, `${step.id}/capture`);
                captures.push({ chapter: chapter.id, step: step.id, file: step.capture.file });
            }
        }
    }
    return { steps, assertions, captures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    // every step that exists, also the smoke chapter's self-test steps (0.4, 0.6) that a chapter only adds when asked
    process.env.CHAIN_SELFTEST ??= '1';
    const dir = process.argv[2] ?? process.env.CHAIN_SCENARIO_DIR ?? fileURLToPath(new URL('.', import.meta.url));
    process.stdout.write(`${JSON.stringify(await listIds(resolve(dir)))}\n`);
}
