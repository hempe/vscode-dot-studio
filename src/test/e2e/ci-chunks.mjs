// Groups checks into jobs for a system with few runners (macOS, playwright.yml): one job per check spent most of its time on the setup
// (Node, .NET, the build, VS Code: about 5 minutes) and GitHub gave the run so few macOS runners at once that 73 of 149 jobs were
// cancelled while still queued (run 51542920486). A job runs its checks one after the other (playwright-os.yml).
//   node ci-chunks.mjs <budget minutes per job> <check>...   prints {"checks": [...], "timeouts": {...}} (one line)
// A job's checks are one string, the names separated by spaces; the checks that need a step of their own in playwright-os.yml
// (VSCodium, the .vsix) get a job each. A job's limit: each check's budget + 3 (the step's own limit) + 10 for the setup.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Checks with a setup step that tests matrix.check for their name (playwright-os.yml: VSCodium and the .vsix, xdotool, Mono) */
export const alone = new Set(['check-vscodium.mjs', 'check-restricted-mode.mjs', 'check-hover-real-mouse.mjs', 'check-net-framework-mono.mjs', 'check-net-framework-mono-install.mjs', 'check-ef6-servers.mjs']);

/** The jobs for `checks` (first fit, the longest first), each at most `cap` budget minutes (a longer check gets a job of its own) */
export function chunk(checks, budgets, cap) {
    const budget = check => budgets[check] ?? budgets.default;
    const jobs = [];
    for (const check of [...new Set(checks)].sort((a, b) => budget(b) - budget(a) || a.localeCompare(b))) {
        const job = alone.has(check) ? undefined : jobs.find(j => !j.alone && j.minutes + budget(check) <= cap);
        if (job) { job.checks.push(check); job.minutes += budget(check); } else jobs.push({ checks: [check], minutes: budget(check), alone: alone.has(check) });
    }
    const names = jobs.map(j => j.checks.sort().join(' '));
    const timeouts = Object.fromEntries(jobs.map((j, i) => [names[i], Math.min(360, j.checks.reduce((sum, c) => sum + budget(c) + 3, 0) + 10)]));
    return { checks: names, timeouts };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [cap, ...checks] = process.argv.slice(2);
    const budgets = JSON.parse(readFileSync(join(import.meta.dirname, 'budgets.json'), 'utf8'));
    console.log(JSON.stringify(chunk(checks, budgets, Number(cap))));
}
