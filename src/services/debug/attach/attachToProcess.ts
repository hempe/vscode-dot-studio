import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { SolutionService } from '../../solution/solutionService';
import { solutionWorkspaceFolder } from '../../solution/workspaceFolders';
import { hasCSharpExtension, recommendedCSharpExtension } from '../../shared/csharpExtensionCheck';
import { decodeWindowsProcessOutput, parsePsOutput, parseWindowsProcesses, ProcessEntry, WINDOWS_PROCESS_SCRIPT } from './processList';
import { parseLsof, parseNetstat, parseSs, PortsByPid } from './listeningPorts';
import { findDotnetProcesses, SolutionProjectRef } from './dotnetProcesses';
import { AttachItem, buildAttachItems } from './attachItems';
import { t } from '../../../core/i18n';

const log = logger('AttachToProcess');

const LIST_TIMEOUT = 15000;

function run(file: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(file, args, { timeout: LIST_TIMEOUT, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
            if (error) {
                reject(error);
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
    if (!hasCSharpExtension()) {
        vscode.window.showWarningMessage(
            t('Attach to Process needs a C# extension for the debugger. Install {0}.', recommendedCSharpExtension()));
        return;
    }

    let items: AttachItem[];
    try {
        const started = Date.now();
        const [entries, ports] = await Promise.all([listProcesses(), listPorts()]);
        log.info(`Listed ${entries.length} processes and ${ports.size} with listening ports in ${Date.now() - started} ms`);
        items = buildAttachItems(findDotnetProcesses(entries, { projects: solutionProjects(), selfPid: process.pid }), ports);
    } catch (error) {
        log.error('Listing the processes failed:', error);
        vscode.window.showErrorMessage(t('Could not list the running processes: {0}', error instanceof Error ? error.message : String(error)));
        return;
    }

    if (items.length === 0) {
        vscode.window.showInformationMessage(t('No running .NET processes found. Start the app first, then attach.'));
        return;
    }

    const picked = await vscode.window.showQuickPick<AttachItem>(items, {
        title: t('Attach to Process'),
        placeHolder: t('Select a .NET process (type a project name, port or pid)'),
        matchOnDescription: true,
        matchOnDetail: true,
    });
    if (!picked) {
        return;
    }

    log.info(`Attaching to ${picked.label}`);
    const started = await vscode.debug.startDebugging(solutionWorkspaceFolder(), {
        name: `Attach: ${picked.label}`,
        type: 'coreclr',
        request: 'attach',
        processId: picked.pid,
    });
    if (!started) {
        vscode.window.showErrorMessage(t('Could not attach the debugger to {0}.', picked.label));
    }
}
