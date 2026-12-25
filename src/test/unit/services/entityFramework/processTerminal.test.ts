// The task terminal that runs an Entity Framework command with a connection string and shows its command line masked
vi.mock('vscode', () => {
    class EventEmitter<T> {
        private listeners: ((value: T) => void)[] = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return { dispose: () => undefined }; };
        fire(value: T) { this.listeners.forEach(listener => listener(value)); }
    }
    return { EventEmitter };
}, { virtual: true });

import { describe, expect, it, vi } from "vitest";

import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { ChildProcess } from 'child_process';
import { waitFor } from '@testing-library/react';
import { processTerminal } from '../../../../services/entityFramework/processTerminal';

function fakeChild() {
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    return child;
}

function started() {
    const child = fakeChild();
    const start = vi.fn(() => child as unknown as ChildProcess);
    const stop = vi.fn();
    const exits: number[] = [];
    const terminal = processTerminal('dotnet', ['ef', '--connection', 'Server=.;Password=S3cret'], '/w', "dotnet ef --connection 'Server=.;Password=***'", { start, stop }, code => exits.push(code));
    const written: string[] = [];
    const closed: (number | void)[] = [];
    terminal.onDidWrite(text => written.push(text));
    terminal.onDidClose!(code => closed.push(code));
    terminal.open(undefined);
    return { child, start, stop, terminal, written, closed, exits };
}

describe('processTerminal', () => {
    it('shows the given line instead of the real one, runs the process without a shell and passes its output on with CRLF', async () => {
        const { child, start, written, closed, exits } = started();
        expect(start).toHaveBeenCalledWith('dotnet', ['ef', '--connection', 'Server=.;Password=S3cret'], '/w');
        expect(written[0]).toBe("Executing task: dotnet ef --connection 'Server=.;Password=***'\r\n\r\n");
        child.stdout.write('Build started...\nDone.\n');
        child.stderr.write('warn\r\n');
        await waitFor(() => expect(written.slice(1)).toEqual(['Build started...\r\nDone.\r\n', 'warn\r\n']));
        expect(written.join('')).not.toContain('S3cret');
        child.emit('close', 3);
        expect(closed).toEqual([3]);
        expect(exits).toEqual([3]);
    });

    it('a process that cannot start: its error and exit code 1, once', () => {
        const { child, written, closed, exits } = started();
        child.emit('error', new Error('spawn dotnet ENOENT'));
        child.emit('close', null);
        expect(exits).toEqual([1]);
        expect(written[written.length - 1]).toBe('spawn dotnet ENOENT\r\n');
        expect(closed).toEqual([1]);
    });

    it('Ctrl+C stops the process; closing the terminal kills a process that still runs', () => {
        const { child, stop, terminal } = started();
        terminal.handleInput!('x');
        expect(stop).not.toHaveBeenCalled();
        terminal.handleInput!('\x03');
        expect(stop).toHaveBeenCalledWith(child, 'SIGINT');
        terminal.close();
        expect(stop).toHaveBeenLastCalledWith(child, 'SIGTERM');

        const ended = started();
        ended.child.emit('close', 0);
        ended.terminal.close();
        ended.terminal.handleInput!('\x03');
        expect(ended.stop).not.toHaveBeenCalled();
    });
});
