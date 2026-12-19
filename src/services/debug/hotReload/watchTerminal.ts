import * as vscode from 'vscode';
import { ChildProcess, spawn } from 'child_process';
import { killProcessTree } from '../../../core/processTree';
import { t } from '../../../core/i18n';

/** How long the processes of a stopped dotnet watch get before they are killed */
const KILL_AFTER = 5000;

export interface WatchProcess {
    readonly command: string;
    readonly args: readonly string[];
    readonly cwd: string;
}

/**
 * The terminal of "Start with dotnet watch (Hot Reload)": runs `dotnet watch` and shows its output. A terminal that runs a program
 * directly (`shellPath`) is closed by VS Code when the program exits with an error, and its output with it, so the reason why
 * dotnet watch ended was gone (#66). This one stays open after a non-zero exit, says the exit code and closes on a key, as a task's
 * terminal does. Ctrl+C and closing the terminal end dotnet watch and the app it started (its process group; Windows: its tree); then, or after a normal
 * exit, the terminal closes.
 */
export class WatchPseudoterminal implements vscode.Pseudoterminal {
    private readonly written = new vscode.EventEmitter<string>();
    private readonly closed = new vscode.EventEmitter<number | void>();
    readonly onDidWrite = this.written.event;
    readonly onDidClose = this.closed.event;
    private child: ChildProcess | undefined;
    /** Ended by Ctrl+C or by closing the terminal */
    private stopping = false;
    /** The exit code while the terminal waits for a key after a failure */
    private failed: number | undefined;
    private done = false;

    constructor(
        private readonly process: WatchProcess,
        private readonly start: typeof spawn = spawn,
        private readonly kill: (pid: number, platform: NodeJS.Platform) => void = killProcessTree,
        private readonly platform: NodeJS.Platform = globalThis.process.platform,
        private readonly signalGroup: (pid: number, signal: NodeJS.Signals) => void = (pid, signal) => globalThis.process.kill(-pid, signal),
    ) { }

    open(): void {
        const child = this.start(this.process.command, [...this.process.args], {
            cwd: this.process.cwd,
            // Without a terminal of its own .NET leaves out the colours unless told to keep them
            env: { ...globalThis.process.env, DOTNET_SYSTEM_CONSOLE_ALLOW_ANSI_COLOR_REDIRECTION: '1' },
            stdio: ['ignore', 'pipe', 'pipe'],
            // A process group of its own, so Ctrl+C and closing end the app dotnet watch started too (Windows: taskkill /T)
            detached: this.platform !== 'win32',
            windowsHide: true,
        });
        this.child = child;
        child.stdout?.on('data', data => this.write(String(data)));
        child.stderr?.on('data', data => this.write(String(data)));
        child.on('error', error => this.ended(1, error.message));
        child.on('exit', code => this.ended(code ?? 0));
    }

    handleInput(data: string): void {
        if (this.failed !== undefined) {
            this.finish(this.failed);
        } else if (data.includes('\x03')) {
            this.stop();
        }
    }

    close(): void {
        this.stop();
    }

    private stop(): void {
        const child = this.child;
        if (this.done || !child?.pid || child.exitCode !== null) {
            return;
        }
        this.stopping = true;
        if (this.platform === 'win32') {
            this.kill(child.pid, this.platform);
            return;
        }
        // SIGHUP to the group, as a closed terminal does: dotnet watch takes SIGTERM and SIGINT for the app's end and waits for a change
        // (SDK 10.0.405), SIGHUP ends it and the app. Whatever is left after a few seconds is killed
        const pid = child.pid;
        this.signal(pid, 'SIGHUP');
        setTimeout(() => { if (child.exitCode === null && child.signalCode === null) { this.signal(pid, 'SIGKILL'); } }, KILL_AFTER).unref?.();
    }

    private signal(pid: number, signal: NodeJS.Signals): void {
        try {
            this.signalGroup(pid, signal);
        } catch {
            // gone already
        }
    }

    private ended(code: number, reason?: string): void {
        if (this.done || this.failed !== undefined) {
            return;
        }
        if (this.stopping || (code === 0 && !reason)) {
            this.finish(code);
            return;
        }
        this.failed = code;
        if (reason) {
            this.write(`${reason}\n`);
        }
        this.write(`\n${t('dotnet watch exited with code {0}. Press any key to close the terminal.', code)}\n`);
    }

    private finish(code: number): void {
        if (this.done) {
            return;
        }
        this.done = true;
        this.closed.fire(code);
    }

    private write(text: string): void {
        this.written.fire(text.replace(/\r?\n/g, '\r\n'));
    }
}
