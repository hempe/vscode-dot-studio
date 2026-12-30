import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { DOTNET_DOWNLOAD_URL, SdkProblem, parseSdkList, parseSdkProbe, sdkDownloadUrl } from './dotnetSdkStatus';

const log = logger('DotnetSdkCheck');

const TIMEOUT = 30000;

function run(args: string[], cwd: string): Promise<{ code?: string | number; stdout: string; stderr: string }> {
    return new Promise(resolve => {
        execFile('dotnet', args, { cwd, timeout: TIMEOUT, maxBuffer: 1024 * 1024, windowsHide: true, env: { ...process.env, DOTNET_NOLOGO: '1' } },
            (error, stdout, stderr) => {
                const failure = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
                resolve({ code: failure ? (failure.killed ? 'ETIMEDOUT' : failure.code ?? 'failed') : undefined, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
            });
    });
}

/** What `dotnet --version` in the folder says about the SDK: undefined when one answers */
export async function probeSdk(folder: string): Promise<SdkProblem | undefined> {
    return parseSdkProbe(await run(['--version'], folder));
}

/** The installed SDK versions (`dotnet --list-sdks` ignores global.json); empty when it can't tell */
async function installedSdks(folder: string): Promise<string[]> {
    const result = await run(['--list-sdks'], folder);
    return result.code === undefined ? parseSdkList(result.stdout) : [];
}

/** Problems already shown in this window (one key per problem and folder), so a reload of the solution doesn't repeat them */
const shown = new Set<string>();
/** The folder of the open solution whose SDK has a problem, as last seen: F5 checks it again (and only then) */
let known: { folder: string; problem: SdkProblem } | undefined;

/** Forgets what was shown and seen (tests) */
export function resetSdkCheck(): void {
    shown.clear();
    known = undefined;
}

const problemKey = (problem: SdkProblem, folder: string) => problem.kind === 'missing' ? 'missing' : `${problem.globalJson ?? folder}|${problem.requested}`;

/**
 * Says when the folder of a solution has no usable .NET SDK, as Visual Studio does when it opens one: `dotnet` not found (or with
 * runtimes only), or a `global.json` that asks for an SDK that is not installed (the version, the installed ones, its download page and
 * the file). Once per window and problem. Not awaited by the solution's load.
 */
export async function checkDotnetSdk(folder: string): Promise<SdkProblem | undefined> {
    const problem = await probeSdk(folder);
    known = problem ? { folder, problem } : undefined;
    if (!problem) {
        return undefined;
    }
    log.warn(problem.kind === 'missing' ? 'No .NET SDK found (dotnet is not in PATH or has no SDK)'
        : `global.json asks for the .NET SDK ${problem.requested}, which is not installed (${problem.globalJson ?? folder})`);
    const key = problemKey(problem, folder);
    if (!shown.has(key)) {
        shown.add(key);
        void showSdkProblem(problem, folder);
    }
    return problem;
}

/**
 * Before a start (F5, Ctrl+F5): when the solution's folder had no usable SDK, checks again and says it again; true while the problem
 * is there (the start would only fail in its build). Nothing is run when the SDK was fine.
 */
export async function sdkMissingBeforeStart(): Promise<boolean> {
    if (!known) {
        return false;
    }
    const problem = await probeSdk(known.folder);
    if (!problem) {
        known = undefined;
        return false;
    }
    known = { folder: known.folder, problem };
    log.info('Not started: the .NET SDK is missing');
    // Modal, as Visual Studio's question after a failed build: the start was asked for and does not happen
    void showSdkProblem(problem, known.folder, true);
    return true;
}

/**
 * F5 and every other start through a `coreclr` launch configuration: not started while the solution has no usable SDK (its pre-launch
 * build would fail with "dotnet: not found", or dotnet's own global.json message in the terminal), the message says what is missing
 */
export class SdkDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
    async resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration | undefined> {
        return config.request === 'launch' && await sdkMissingBeforeStart() ? undefined : config;
    }
}

async function showSdkProblem(problem: SdkProblem, folder: string, modal = false): Promise<void> {
    const options = { modal };
    if (problem.kind === 'missing') {
        const download = t('Download .NET SDK');
        const choice = await vscode.window.showWarningMessage(
            t('The .NET SDK was not found. Building, running and debugging the solution need it: install it, then restart VS Code.'), options, download);
        if (choice === download) {
            await vscode.env.openExternal(vscode.Uri.parse(DOTNET_DOWNLOAD_URL));
        }
        return;
    }
    const installed = await installedSdks(folder);
    const file = problem.globalJson ?? path.join(folder, 'global.json');
    const message = installed.length > 0
        ? t('global.json asks for the .NET SDK {0}, which is not installed (installed: {1}). Install it, or change the version in global.json.', problem.requested, installed.join(', '))
        : t('global.json asks for the .NET SDK {0}, which is not installed. Install it, or change the version in global.json.', problem.requested);
    const download = t('Download .NET SDK {0}', problem.requested);
    const open = t('Open global.json');
    const choice = await vscode.window.showWarningMessage(message, options, download, open);
    if (choice === download) {
        await vscode.env.openExternal(vscode.Uri.parse(sdkDownloadUrl(problem.requested)));
    } else if (choice === open) {
        await vscode.window.showTextDocument(vscode.Uri.file(file));
    }
}
