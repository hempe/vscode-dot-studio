import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import { t } from '../../core/i18n';

/** Starts the process (no shell) and stops it with what it started; replaced in tests */
export interface ProcessControl {
    start(file: string, args: string[], cwd: string): ChildProcess;
    stop(child: ChildProcess, signal: NodeJS.Signals): void;
}

const processControl: ProcessControl = {
    // Its own process group on Linux and macOS, so Ctrl+C reaches what `dotnet ef` starts (its build) as in a terminal.
    // .NET writes colours also when its output is not a terminal.
    start: (file, args, cwd) => spawn(file, args, {
        cwd, windowsHide: true, detached: process.platform !== 'win32',
        env: { ...process.env, DOTNET_SYSTEM_CONSOLE_ALLOW_ANSI_COLOR_REDIRECTION: '1' },
    }),
    stop: (child, signal) => {
        if (child.pid === undefined) {
            return;
        }
        if (process.platform === 'win32') {
            // Windows has no Ctrl+C for a process without a console of its own: the process and those it started end
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => undefined);
            return;
        }
        try {
            process.kill(-child.pid, signal);
        } catch {
            child.kill(signal);
        }
    },
};

/**
 * A task terminal that runs a process (no shell) and shows `shownLine` as its command line. For a command line that holds a
 * secret (an Entity Framework connection string with a password): a ProcessExecution task has VS Code echo the real command
 * line at the top of the terminal, where it stays in the scrollback; this one shows the line with the secrets masked.
 * `onExit` gets the exit code (1 when the process could not start).
 */
export function processTerminal(file: string, args: string[], cwd: string, shownLine: string, control: ProcessControl = processControl,
    onExit?: (code: number) => void): vscode.Pseudoterminal {
    const write = new vscode.EventEmitter<string>();
    const close = new vscode.EventEmitter<number | void>();
    let child: ChildProcess | undefined;
    let ended = false;
    const out = (text: string) => write.fire(text.replace(/\r?\n/g, '\r\n'));
    const end = (code: number) => {
        if (!ended) {
            ended = true;
            close.fire(code);
            onExit?.(code);
        }
    };
    return {
        onDidWrite: write.event,
        onDidClose: close.event,
        open: () => {
            out(`${t('Executing task: {0}', shownLine)}\n\n`);
            child = control.start(file, args, cwd);
            child.stdout?.setEncoding('utf8');
            child.stderr?.setEncoding('utf8');
            child.stdout?.on('data', out);
            child.stderr?.on('data', out);
            child.on('error', error => {
                out(`${error.message}\n`);
                end(1);
            });
            child.on('close', code => end(code ?? 1));
        },
        close: () => {
            if (!ended && child) {
                control.stop(child, 'SIGTERM');
            }
        },
        // Ctrl+C stops the command, as in a task's own terminal
        handleInput: data => {
            if (data === '\x03' && !ended && child) {
                control.stop(child, 'SIGINT');
            }
        },
    };
}
