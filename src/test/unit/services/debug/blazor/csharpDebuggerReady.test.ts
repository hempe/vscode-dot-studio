vi.mock('vscode', () => ({}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BlazorWaitForCSharpProvider, CSHARP_READY_WAIT_MS } from '../../../../../services/debug/blazor/csharpDebuggerReady';

const config = { name: 'Startup', type: 'blazorwasm', request: 'launch' };

describe('BlazorWaitForCSharpProvider', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    // Microsoft's C# extension registers its blazorwasm provider only once its C# server initialized: F5 before that ended in "Couldn't find
    // a debug adapter descriptor for debug type 'blazorwasm'" (Windows CI run 53301828385). VS Code calls the providers one after the
    // other from a list that grows meanwhile: ours waits, then the C# extension's runs
    it('hands the entry on only once the C# extension has initialized', async () => {
        let ready!: () => void;
        const provider = new BlazorWaitForCSharpProvider(() => new Promise<void>(resolve => { ready = resolve; }));
        let resolved: unknown;
        void provider.resolveDebugConfiguration(undefined, config).then(result => { resolved = result; });
        await vi.advanceTimersByTimeAsync(5000);
        expect(resolved).toBeUndefined();
        ready();
        await vi.advanceTimersByTimeAsync(0);
        expect(resolved).toBe(config);
    });

    it('does not wait for a C# extension that is ready, missing or fails', async () => {
        for (const ready of [() => Promise.resolve(), () => Promise.reject(new Error('no server')), () => undefined]) {
            const provider = new BlazorWaitForCSharpProvider(ready as () => Promise<void> | undefined);
            const result = provider.resolveDebugConfiguration(undefined, config);
            await vi.advanceTimersByTimeAsync(0);
            expect(await result).toBe(config);
        }
    });

    it('gives up waiting after a while: F5 goes on, and the C# extension says what is missing', async () => {
        const provider = new BlazorWaitForCSharpProvider(() => new Promise<void>(() => { /* never */ }));
        let resolved: unknown;
        void provider.resolveDebugConfiguration(undefined, config).then(result => { resolved = result; });
        await vi.advanceTimersByTimeAsync(CSHARP_READY_WAIT_MS - 1);
        expect(resolved).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect(resolved).toBe(config);
    });

    it('leaves other requests alone (attach)', async () => {
        const provider = new BlazorWaitForCSharpProvider(() => new Promise<void>(() => { /* never */ }));
        const attach = { ...config, request: 'attach' };
        expect(await provider.resolveDebugConfiguration(undefined, attach)).toBe(attach);
    });
});
