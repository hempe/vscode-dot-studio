import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { SolutionService } from '../../solution/solutionService';
import { solutionWorkspaceFolder } from '../../solution/workspaceFolders';
import { hasCSharpExtension, recommendedCSharpExtension } from '../../shared/csharpExtensionCheck';
import { ownDebuggerCommand } from '../ownDebugger/ownDebugger';
import { decodeWindowsProcessOutput, parsePsOutput, parseWindowsProcesses, ProcessEntry, WINDOWS_PROCESS_SCRIPT } from './processList';
import { parseLsof, parseNetstat, parseSs, PortsByPid } from './listeningPorts';
import { findDotnetProcesses, SolutionProjectRef } from './dotnetProcesses';
import { AttachItem, buildAttachItems } from './attachItems';
import { t } from '../../../core/i18n';

const log = logger('AttachToProcess');

/**
 * The first PowerShell process list after Windows starts took 3.5 to 9 s on idle CI runners (the former limit was 15 s, which a busy
 * machine can pass); the picker is open and busy meanwhile
 */
const LIST_TIMEOUT_SECONDS = 60;

function run(file: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(file, args, { timeout: LIST_TIMEOUT_SECONDS * 1000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
            if (error && (error as { killed?: boolean }).killed) {
                reject(new Error(t('{0} did not answer within {1} seconds.', file, LIST_TIMEOUT_SECONDS)));
            } else if (error) {
                const detail = String(stderr ?? '').trim().split(/\r?\n/)[0];
                reject(detail ? new Error(`${error.message.split(/\r?\n/)[0]}: ${detail}`) : error);
            } else {
                resolve(stdout);
            }
        });
    });
}

async function listProcesses(): Promise<ProcessEntry[]> {
    if (process.platform === 'win32') {
        const output = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROCESS_SCRIPT]);
        return parseWindowsProcesses(decodeWindowsProcessOutput(output));
    }
    return parsePsOutput(await run('ps', ['-ww', '-eo', 'pid=,ppid=,args=']));
}

/** Listening ports per process; whatever fails just means no ports in the list */
async function listPorts(): Promise<PortsByPid> {
    try {
        if (process.platform === 'win32') {
            return parseNetstat(await run('netstat', ['-ano', '-p', 'TCP']));
        }
        if (process.platform === 'darwin') {
            return parseLsof(await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn']));
        }
        try {
            return parseSs(await run('ss', ['-ltnpH']));
        } catch (error) {
            log.debug('ss failed, trying lsof:', error);
            return parseLsof(await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn']));
        }
    } catch (error) {
        log.warn('Listing the listening ports failed:', error);
        return new Map();
    }
}

function solutionProjects(): SolutionProjectRef[] {
    const solution = SolutionService.getActiveSolution();
    return solution
        ? Array.from(solution.projects.values()).map(project => ({ name: project.name, directory: path.dirname(project.projectPath) }))
        : [];
}

/** Visual Studio's Debug > Attach to Process: a picker with the running .NET programs, then a coreclr attach */
export async function attachToProcess(): Promise<void> {
    if (!hasCSharpExtension() && !ownDebuggerCommand()) {
        vscode.window.showWarningMessage(
            t('Attach to Process needs a C# extension for the debugger. Install {0}.', recommendedCSharpExtension()));
        return;
    }

    // Open at once and busy while the processes are listed (Visual Studio's dialog opens before its list fills in too)
    const pick = vscode.window.createQuickPick<AttachItem>();
    pick.title = t('Attach to Process');
    pick.placeholder = t('Listing the running processes...');
    pick.matchOnDescription = true;
    pick.matchOnDetail = true;
    pick.busy = true;
    let closed = false;
    const picked = new Promise<AttachItem | undefined>(resolve => {
        pick.onDidHide(() => { closed = true; resolve(undefined); });
        // Enter while the list is loading (or with nothing selected) would resolve with nothing and close the picker later
        pick.onDidAccept(() => {
            const selected = pick.selectedItems[0];
            if (!pick.busy && selected) {
                resolve(selected);
            }
        });
    });
    pick.show();

    let items: AttachItem[];
    try {
        const started = Date.now();
        const [entries, ports] = await Promise.all([listProcesses(), listPorts()]);
        log.info(`Listed ${entries.length} processes and ${ports.size} with listening ports in ${Date.now() - started} ms`);
        items = buildAttachItems(findDotnetProcesses(entries, { projects: solutionProjects(), selfPid: process.pid }), ports);
    } catch (error) {
        log.error('Listing the processes failed:', error);
        pick.dispose();
        vscode.window.showErrorMessage(t('Could not list the running processes: {0}', error instanceof Error ? error.message : String(error)));
        return;
    }
    if (closed) {
        log.info('Attach to Process was closed before the processes were listed');
        pick.dispose();
        return;
    }

    if (items.length === 0) {
        pick.dispose();
        vscode.window.showInformationMessage(t('No running .NET processes found. Start the app first, then attach.'));
        return;
    }

    pick.busy = false;
    pick.placeholder = t('Select a .NET process (type a project name, port or pid)');
    pick.items = items;
    const chosen = await picked;
    pick.dispose();
    if (!chosen) {
        return;
    }

    log.info(`Attaching to ${chosen.label}`);
    const started = await vscode.debug.startDebugging(solutionWorkspaceFolder(), {
        name: `Attach: ${chosen.label}`,
        type: 'coreclr',
        request: 'attach',
        processId: chosen.pid,
    });
    if (!started) {
        vscode.window.showErrorMessage(t('Could not attach the debugger to {0}.', chosen.label));
    }
}
