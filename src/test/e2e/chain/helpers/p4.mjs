// P4's helpers (chapter 4 NuGet, the side tours S-feeds and S-advisories): what the steps need beside steps-lib.mjs (frozen since P0).
// No Playwright and no lib.mjs at the top level (list-ids.mjs imports the chapters under Vitest): reach them through ctx.
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { kill, processTable } from '../runner/processes.mjs';

/** A path as a process's command line has it, for comparing: one kind of slash, lower case (Windows writes `c:\Users` or `C:\Users`) */
const comparable = path => String(path).replace(/\\/g, '/').toLowerCase();

/** The processes whose command line runs something from the workspace's build outputs (a test app in server mode, an app) */
export function processesInOutputs(ctx) {
    const root = comparable(ctx.at(''));
    return processTable().filter(p => p.pid !== process.pid && comparable(p.cmd).includes(root) && /\/bin\//.test(comparable(p.cmd).slice(comparable(p.cmd).indexOf(root))));
}

/**
 * The `bin` folders of the sample's projects deleted, once nothing runs from them. On Windows a process that has a file of `bin` open
 * (the Test Explorer's discovery runs Shop.Core.Tests in server mode right after VS Code starts) makes the delete fail with EPERM (Windows
 * CI 51688738663, 4.1): wait for such processes to end, then kill what is left after `seconds`, and retry the delete until it goes through.
 * Once `bin` is gone nothing can start from it again, so buildContoso's own delete finds nothing to do.
 * Returns what it had to do (for ctx.note).
 */
export async function deleteOutputs(ctx, seconds = 90) {
    const notes = [];
    const ended = await ctx.waitFor(() => processesInOutputs(ctx).length === 0, seconds, 500);
    if (!ended) {
        const left = processesInOutputs(ctx);
        notes.push(`killed what still ran from bin after ${seconds} s: ${left.map(p => `${p.pid} ${p.cmd.slice(0, 160)}`).join(' | ')}`);
        kill(left.map(p => p.pid));
    }
    const folders = () => ['src', 'tests'].flatMap(dir => existsSync(ctx.at(dir)) ? readdirSync(ctx.at(dir)).map(project => ctx.at(dir, project, 'bin')) : []).filter(existsSync);
    let error;
    const gone = await ctx.waitFor(() => {
        try {
            for (const folder of folders()) rmSync(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
            return folders().length === 0;
        } catch (e) {
            error = e;
            // a holder that started after the wait (a second discovery): stop it as well
            kill(processesInOutputs(ctx).map(p => p.pid));
            return false;
        }
    }, 60, 1000);
    if (!gone) throw new Error(`the build outputs could not be deleted: ${error?.message}`);
    if (error) notes.push(`the delete needed retries: ${error.message}`);
    return notes;
}

/**
 * Writes a file of the workspace, again while Windows says it is busy: EBUSY/EPERM while another process has it open (the extension's
 * `dotnet msbuild -getProperty` reading Shop.Worker.csproj: Windows CI 51673752992, 4.13). Waits up to `seconds`.
 */
export async function writeWhenFree(ctx, path, text, seconds = 30) {
    let error;
    const ok = await ctx.waitFor(() => {
        try { mkdirSync(dirname(ctx.at(path)), { recursive: true }); writeFileSync(ctx.at(path), text); return true; } catch (e) { error = e; return false; }
    }, seconds, 250);
    if (!ok) throw new Error(`${path} could not be written in ${seconds} s: ${error?.message}`);
}

/** Deletes a file or folder of the workspace (or a path given whole), again while Windows says it is busy */
export async function removeWhenFree(ctx, path, seconds = 30) {
    let error;
    const ok = await ctx.waitFor(() => {
        try { rmSync(path, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); return !existsSync(path); } catch (e) { error = e; return false; }
    }, seconds, 500);
    if (!ok) throw new Error(`${path} could not be deleted in ${seconds} s: ${error?.message}`);
}

/**
 * A command in the workspace with the chapter's environment (steps-lib.mjs homeEnv) and `env` added: { code, out } once it ended (at most
 * `seconds`). For what runIn cannot give: the machine-wide NuGet folder of chapter 4's launch.env (NUGET_COMMON_APPLICATION_DATA).
 */
export async function runWith(ctx, command, args, { env = {}, cwd = ctx.at(''), seconds = 300 } = {}) {
    const { spawn } = await import('node:child_process');
    const { homeEnv } = await import('../steps-lib.mjs');
    return new Promise(resolve => {
        const child = spawn(command, args, { cwd, env: { ...homeEnv(ctx), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    });
}

/**
 * The machine-wide NuGet config folder chapter 4 gives VS Code (launch.env NUGET_COMMON_APPLICATION_DATA: NuGet reads
 * <it>/NuGet/Config/*.config instead of /etc/opt's on Linux); on Windows NuGet has no variable for it: %ProgramFiles(x86)%, written on CI
 * only (the runner is an administrator); macOS: none (NuGet reads only /Library/Application Support there, root's).
 */
export function machineWideRoot(platform = process.platform, env = process.env) {
    if (platform === 'darwin') return undefined;
    if (platform === 'win32') return env.CI ? env['ProgramFiles(x86)'] : undefined;
    return MACHINE_WIDE_LINUX;
}
/** The fixed folder of chapter 4's NUGET_COMMON_APPLICATION_DATA on Linux (launch.env is known before the run's work folder is) */
export const MACHINE_WIDE_LINUX = join(tmpdir(), 'shinobi-chain-p4-machine-wide');
