// Steps and side tours marked per system and per need (P0 of the chain migration): `only: ['linux']` runs it on Linux only, `needs:
// ['docker']` only where Docker answers. Where it does not run, each of its assertions is NOT RUN with the reason (`only linux`,
// `needs docker (docker info failed)`), as the old checks skipped (`platform !== 'linux'` and the like). No Playwright here
// (chainRunner.test.ts loads it); the probes run a command at most once per run.
import { spawnSync } from 'node:child_process';

/** The systems `only` names: process.platform's names as people say them */
export const SYSTEMS = ['linux', 'windows', 'macos'];
export const systemOf = (platform = process.platform) => platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : platform;

const run = (command, args) => {
    const r = spawnSync(command, args, { encoding: 'utf8', timeout: 30000, shell: process.platform === 'win32' && !/\.exe$/i.test(command) });
    return { ok: r.status === 0 && !r.error, text: `${r.stdout ?? ''}${r.stderr ?? ''}`, error: r.error?.message };
};
const onPath = name => run(process.platform === 'win32' ? 'where' : 'which', [name]).ok;

/**
 * The needs a step or side tour can name. Each probe returns undefined when the need is met, else why not (the NOT RUN line's reason).
 *   docker, podman        the engine answers (`docker info`), Linux containers
 *   mono                  mono on PATH (the .NET Framework apps on Linux and macOS)
 *   xdotool               the X pointer of the run's display (Linux)
 *   netns                 a network namespace without the network (`unshare -rn`, Linux)
 *   sdk:<major>           a .NET SDK of that major version (`dotnet --list-sdks`)
 *   runtime:<major>       a .NET runtime of that major version (`dotnet --list-runtimes`)
 *   cmd:<name>            a command on PATH
 *   env:<NAME>            an environment variable that is set (a folder or executable given to the run, e.g. env:VSCODIUM_EXECUTABLE)
 */
export const PROBES = {
    docker: () => run('docker', ['info']).ok ? undefined : 'docker info failed',
    podman: () => run('podman', ['info']).ok ? undefined : 'podman info failed',
    mono: () => onPath('mono') ? undefined : 'no mono on PATH',
    xdotool: () => process.platform !== 'linux' ? 'xdotool is Linux only' : onPath('xdotool') ? undefined : 'no xdotool on PATH',
    netns: () => process.platform !== 'linux' ? 'network namespaces are Linux only' : run('unshare', ['-rn', 'true']).ok ? undefined : 'unshare -rn failed',
};
const PARAMETRIC = {
    sdk: major => new RegExp(`^${major}\\.`, 'm').test(run('dotnet', ['--list-sdks']).text) ? undefined : `no .NET SDK ${major}`,
    runtime: major => new RegExp(`^Microsoft\\.NETCore\\.App ${major}\\.`, 'm').test(run('dotnet', ['--list-runtimes']).text) ? undefined : `no .NET ${major} runtime`,
    cmd: name => onPath(name) ? undefined : `no ${name} on PATH`,
    env: name => process.env[name] ? undefined : `${name} is not set`,
};

/** A need's name is known: one of PROBES, or sdk:/runtime:<major>, cmd:<name>, env:<NAME> */
export function knownNeed(need) {
    if (typeof need !== 'string') return false;
    if (Object.hasOwn(PROBES, need)) return true;
    const m = /^(sdk|runtime|cmd|env):(.+)$/.exec(need);
    if (!m) return false;
    if (m[1] === 'sdk' || m[1] === 'runtime') return /^\d+$/.test(m[2]);
    return /^[A-Za-z0-9_.-]+$/.test(m[2]);
}

/** The problems of an `only` or `needs` value ([] when fine) */
export function gateProblems({ only, needs }) {
    const errors = [];
    if (only !== undefined && !(Array.isArray(only) && only.length && only.every(o => SYSTEMS.includes(o)))) errors.push(`only lists systems of ${SYSTEMS.join(', ')}`);
    if (needs !== undefined) {
        if (!Array.isArray(needs) || !needs.length) errors.push('needs is a list');
        else for (const need of needs) if (!knownNeed(need)) errors.push(`needs: unknown need ${JSON.stringify(need)} (${Object.keys(PROBES).join(', ')}, sdk:<major>, runtime:<major>, cmd:<name>, env:<NAME>)`);
    }
    return errors;
}

/** Probes each need once per run (a cache by name); `probe(need)` can be given (tests) */
export function needsChecker(probe = need => {
    if (Object.hasOwn(PROBES, need)) return PROBES[need]();
    const m = /^(sdk|runtime|cmd|env):(.+)$/.exec(need);
    return PARAMETRIC[m[1]](m[2]);
}) {
    const cache = new Map();
    return need => {
        if (!cache.has(need)) cache.set(need, probe(need));
        return cache.get(need);
    };
}

/**
 * Why a step or side tour does not run here, or undefined when it runs: `only` without this system → `only linux` (the systems it
 * runs on, comma-separated), a missing need → `needs docker (docker info failed)`.
 */
export function skipReason({ only, needs } = {}, { system = systemOf(), missing = needsChecker() } = {}) {
    if (only?.length && !only.includes(system)) return `only ${only.join(', ')}`;
    for (const need of needs ?? []) {
        const why = missing(need);
        if (why) return `needs ${need} (${why})`;
    }
    return undefined;
}

/** The NOT RUN results of a step that does not run here: its /run, each expect, and the pose of a step with a capture */
export function notRunResults(step, reason) {
    const ids = [`${step.id}/run`, ...(step.expect ?? []).map(e => e.id), ...(step.capture ? [`${step.id}/pose`] : [])];
    return ids.map(assertion => ({ step: step.id, assertion, title: step.title, result: 'not-run', seconds: 0, detail: reason }));
}
