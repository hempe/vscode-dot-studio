import { EventEmitter as NodeEmitter } from 'events';

jest.mock('vscode', () => {
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => {
            this.listeners.push(listener);
            return { dispose: () => { this.listeners = this.listeners.filter(l => l !== listener); } };
        };
        fire(value: T) { this.listeners.forEach(listener => listener(value)); }
        dispose() { this.listeners = []; }
    }
    return { EventEmitter };
}, { virtual: true });

import { WatchPseudoterminal } from './watchTerminal';

/** A stand-in for a spawned process: stdout, stderr, exit and error */
function fakeChild(pid = 4242) {
    const child = new NodeEmitter() as NodeEmitter & { pid: number; stdout: NodeEmitter; stderr: NodeEmitter; exitCode: number | null; signalCode: string | null };
    child.pid = pid;
    child.stdout = new NodeEmitter();
    child.stderr = new NodeEmitter();
    child.exitCode = null;
    child.signalCode = null;
    return child;
}

function setup(platform: NodeJS.Platform = 'linux') {
    const child = fakeChild();
    const spawn = jest.fn(() => child);
    const kill = jest.fn();
    const signals: Array<[number, string]> = [];
    const pty = new WatchPseudoterminal({ command: 'dotnet', args: ['watch', 'run', '--non-interactive'], cwd: '/p' }, spawn as never, kill, platform,
        (pid, signal) => { signals.push([pid, signal]); });
    const written: string[] = [];
    const closed: Array<number | void> = [];
    pty.onDidWrite(text => written.push(text));
    pty.onDidClose!(code => closed.push(code));
    pty.open();
    const exit = (code: number | null, signal: string | null = null) => { child.exitCode = code; child.signalCode = signal; child.emit('exit', code, signal); };
    return { child, spawn, kill, signals, pty, written, closed, exit, text: () => written.join('') };
}

describe('WatchPseudoterminal (#66: a failed dotnet watch keeps its terminal and its output)', () => {
    it('starts dotnet watch in the project folder, in a process group of its own outside Windows', () => {
        const { spawn } = setup();
        expect(spawn).toHaveBeenCalledWith('dotnet', ['watch', 'run', '--non-interactive'],
            expect.objectContaining({ cwd: '/p', detached: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    });

    it('does not detach on Windows (taskkill /T ends the tree there)', () => {
        const { spawn } = setup('win32');
        expect(spawn).toHaveBeenCalledWith('dotnet', expect.anything(), expect.objectContaining({ detached: false }));
    });

    it('shows the output with terminal line ends', () => {
        const { child, text } = setup();
        child.stdout.emit('data', Buffer.from('Building...\nBuild FAILED.\n'));
        child.stderr.emit('data', Buffer.from('error\r\n'));
        expect(text()).toBe('Building...\r\nBuild FAILED.\r\nerror\r\n');
    });

    it('stays open after a non-zero exit, says the exit code, and closes on a key', () => {
        const { child, exit, closed, text, pty } = setup();
        child.stdout.emit('data', 'dotnet watch ❌ Something went wrong\n');
        exit(1);
        expect(closed).toEqual([]);
        expect(text()).toContain('dotnet watch ❌ Something went wrong');
        expect(text()).toContain('dotnet watch exited with code 1. Press any key to close the terminal.');
        pty.handleInput!('x');
        expect(closed).toEqual([1]);
    });

    it('closes when dotnet watch ends normally', () => {
        const { exit, closed } = setup();
        exit(0);
        expect(closed).toEqual([0]);
    });

    it('Ctrl+C ends dotnet watch and the app (SIGHUP to its process group, as a closed terminal does) and then closes, whatever the exit code', () => {
        const { pty, signals, exit, closed } = setup();
        pty.handleInput!('\x03');
        expect(signals).toEqual([[4242, 'SIGHUP']]);
        exit(null, 'SIGHUP');
        expect(closed).toHaveLength(1);
    });

    it('closing the terminal ends the process group, and kills what is left after a few seconds', () => {
        jest.useFakeTimers();
        try {
            const { pty, signals } = setup();
            pty.close();
            expect(signals).toEqual([[4242, 'SIGHUP']]);
            jest.advanceTimersByTime(5000);
            expect(signals).toEqual([[4242, 'SIGHUP'], [4242, 'SIGKILL']]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('does not kill a group that ended in time', () => {
        jest.useFakeTimers();
        try {
            const { pty, signals, exit } = setup();
            pty.close();
            exit(null, 'SIGHUP');
            jest.advanceTimersByTime(5000);
            expect(signals).toEqual([[4242, 'SIGHUP']]);
        } finally {
            jest.useRealTimers();
        }
    });

    it('Windows: ends the process tree with taskkill', () => {
        const { pty, kill, signals } = setup('win32');
        pty.close();
        expect(kill).toHaveBeenCalledWith(4242, 'win32');
        expect(signals).toEqual([]);
    });

    it('does not end a process that has already exited', () => {
        const { pty, kill, signals, exit } = setup();
        exit(1);
        pty.close();
        expect(kill).not.toHaveBeenCalled();
        expect(signals).toEqual([]);
    });

    it('stays open with the reason when dotnet cannot be started', () => {
        const { child, closed, text } = setup();
        child.emit('error', new Error('spawn dotnet ENOENT'));
        expect(closed).toEqual([]);
        expect(text()).toContain('spawn dotnet ENOENT');
    });
});
