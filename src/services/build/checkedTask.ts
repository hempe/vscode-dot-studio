import type * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { logger } from '../../core/logger';
import { runTask } from './runTask';

const log = logger('CheckedTask');

/** The errors of an ErrorsOnly MSBuild log: each line that is not blank (MSBuild prefixes some with a node number, "1>") */
export function errorLogLines(text: string): string[] {
    return text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
}

export interface CheckedTaskResult {
    /** What VS Code reported; on Windows 0 can stand for a process whose exit code node-pty never got */
    readonly exitCode: number | undefined;
    /** The errors MSBuild logged */
    readonly errors: readonly string[];
    /** Exit code 0 and no error logged */
    readonly succeeded: boolean;
}

/**
 * Runs an MSBuild task made with an error log (`make` gets the file, e.g. for DotnetTaskDefinition.errorLog) and succeeds only with
 * exit code 0 and no error in the log. On Windows VS Code reported 0 for a dotnet publish that ended with error CONTAINER1013: node-pty's
 * ConPTY pipe closed before the process's exit code arrived (undefined), and VS Code's terminal process reports `exitCode || 0`
 */
export async function runCheckedTask(make: (errorLog: string) => vscode.Task): Promise<CheckedTaskResult> {
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shinobi-task-'));
    const errorLog = path.join(folder, 'errors.log');
    try {
        const exitCode = await runTask(make(errorLog));
        // missing when the process never got to MSBuild (dotnet not found, a refused argument): the exit code tells then
        const errors = errorLogLines(await fs.promises.readFile(errorLog, 'utf8').catch(() => ''));
        if (exitCode === 0 && errors.length) {
            log.warn(`${errors.length} error(s) logged by a task that ended with exit code 0; it failed:`, errors[0]);
        }
        return { exitCode, errors, succeeded: exitCode === 0 && errors.length === 0 };
    } finally {
        await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => undefined);
    }
}
