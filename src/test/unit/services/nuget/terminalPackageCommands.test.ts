// The NuGet manager's background `dotnet list package` waits while a terminal runs a package command (#226)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PACKAGE_COMMAND, terminalCommandEnded, terminalCommandStarted, untilNoPackageCommand, watchTerminalPackageCommands } from '../../../../services/nuget/terminalPackageCommands';

describe('PACKAGE_COMMAND', () => {
    it.each([
        'dotnet add package Serilog',
        'dotnet add src/Shop.Core package Serilog --version 4.2.0',
        'dotnet remove Shop.Core.csproj package Serilog',
        'dotnet package add Serilog --project src/Shop.Core',
        'dotnet.exe add package Serilog',
        '& "C:\\Program Files\\dotnet\\dotnet.exe" add package Serilog',
    ])('matches %s', line => expect(PACKAGE_COMMAND.test(line)).toBe(true));

    it.each(['dotnet build', 'dotnet add reference ../Lib/Lib.csproj', 'dotnet list package', 'git add package.json', 'dotnet restore'])('not %s', line =>
        expect(PACKAGE_COMMAND.test(line)).toBe(false));
});

describe('untilNoPackageCommand', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('resolves at once without a package command, and after one ends when it runs', async () => {
        let done = false;
        await untilNoPackageCommand();

        const other = {};
        terminalCommandStarted(other, 'dotnet build');
        await untilNoPackageCommand();

        const add = {};
        terminalCommandStarted(add, 'dotnet add src/Shop.Worker package PrivLib --version 1.0.0');
        void untilNoPackageCommand().then(() => { done = true; });
        await vi.advanceTimersByTimeAsync(5000);
        expect(done).toBe(false);

        terminalCommandEnded(other);
        await vi.advanceTimersByTimeAsync(0);
        expect(done).toBe(false);
        terminalCommandEnded(add);
        await vi.advanceTimersByTimeAsync(0);
        expect(done).toBe(true);
    });

    it('waits at most the given time for a command that never reports its end', async () => {
        let done = false;
        const stuck = {};
        terminalCommandStarted(stuck, 'dotnet add package Serilog');
        void untilNoPackageCommand(1000).then(() => { done = true; });
        await vi.advanceTimersByTimeAsync(999);
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(done).toBe(true);
        terminalCommandEnded(stuck);
    });

    it('follows VS Code\'s shell executions', async () => {
        const listeners: Record<string, (event: any) => void> = {};
        const watch = watchTerminalPackageCommands({
            onDidStartTerminalShellExecution: listener => { listeners.start = listener; return { dispose() { } }; },
            onDidEndTerminalShellExecution: listener => { listeners.end = listener; return { dispose() { } }; },
        });
        const execution = { commandLine: { value: 'dotnet add package Serilog' } };
        listeners.start({ execution });
        let done = false;
        void untilNoPackageCommand().then(() => { done = true; });
        await vi.advanceTimersByTimeAsync(0);
        expect(done).toBe(false);
        listeners.end({ execution });
        await vi.advanceTimersByTimeAsync(0);
        expect(done).toBe(true);
        watch.dispose();
    });
});
