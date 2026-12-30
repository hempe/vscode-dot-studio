import { logger } from '../../core/logger';

const log = logger('TerminalPackageCommands');

/**
 * `dotnet add package`, `dotnet remove package` and .NET 10's `dotnet package add|remove`, typed in a terminal. While one runs, the
 * NuGet manager's background `dotnet list package` waits (#226): on Windows a project file read at the moment the command writes it
 * made the command fail with "being used by another process" (MSBuild reads it with FileShare.Read). Its restore, before the write,
 * is what makes the manager read the lists again
 */
export const PACKAGE_COMMAND = /\bdotnet(?:\.exe)?["']?\s+(?:(?:add|remove)\b.*\bpackage\b|package\s+(?:add|remove)\b)/i;

/** The longest a read waits for a terminal's command (one that never reports its end must not stop the lists for good) */
const MAX_WAIT_MS = 120_000;

const running = new Set<object>();
let waiting: Array<() => void> = [];

/** A terminal started a command (VS Code's shell integration); only package commands count */
export function terminalCommandStarted(execution: object, commandLine: string): void {
    if (PACKAGE_COMMAND.test(commandLine)) {
        log.debug(`a terminal runs "${commandLine}": the background dotnet list package waits for it`);
        running.add(execution);
    }
}

/** A terminal's command ended */
export function terminalCommandEnded(execution: object): void {
    if (running.delete(execution) && running.size === 0) {
        const resume = waiting;
        waiting = [];
        resume.forEach(go => go());
    }
}

/** Resolves at once when no terminal runs a package command, else when the last one ends (at most `maxMs`) */
export function untilNoPackageCommand(maxMs = MAX_WAIT_MS): Promise<void> {
    if (running.size === 0) {
        return Promise.resolve();
    }
    return new Promise(resolve => {
        const timer = setTimeout(() => {
            waiting = waiting.filter(go => go !== done);
            resolve();
        }, maxMs);
        const done = () => { clearTimeout(timer); resolve(); };
        waiting.push(done);
    });
}

interface ShellExecutionEvent { readonly execution: { readonly commandLine: { readonly value: string } } }
interface ShellExecutionEvents {
    onDidStartTerminalShellExecution(listener: (event: ShellExecutionEvent) => void): { dispose(): void };
    onDidEndTerminalShellExecution(listener: (event: ShellExecutionEvent) => void): { dispose(): void };
}

/** Follows the terminals' commands (`vscode.window`; without shell integration VS Code reports none and nothing waits) */
export function watchTerminalPackageCommands(window: ShellExecutionEvents): { dispose(): void } {
    const started = window.onDidStartTerminalShellExecution(event => terminalCommandStarted(event.execution, event.execution.commandLine.value));
    const ended = window.onDidEndTerminalShellExecution(event => terminalCommandEnded(event.execution));
    return { dispose: () => { started.dispose(); ended.dispose(); } };
}
