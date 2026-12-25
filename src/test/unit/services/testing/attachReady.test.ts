// Debug Test (VSTest): the test host may only run once the breakpoints are set, not as soon as the attach is answered
// (check-multi-target-tests on Windows ran past its breakpoint in 2 of 5 runs, 51485340842)
import { describe, expect, it, vi } from "vitest";

import { attachAndWaitForBreakpoints, type AttachDebugApi } from '../../../../services/testing/attachReady';

type Tracker = { onDidSendMessage?: (m: unknown) => void; onExit?: () => void };

function fakeDebug(started = true) {
    const factories: { createDebugAdapterTracker: (session: any) => Tracker | undefined }[] = [];
    let tracker: Tracker | undefined;
    let disposed = 0;
    let config: any;
    const api = {
        registerDebugAdapterTrackerFactory: (_type: string, factory: any) => { factories.push(factory); return { dispose: () => { disposed++; } }; },
        startDebugging: async (_folder: unknown, configuration: any) => {
            config = configuration;
            // a session of someone else gets no tracker
            expect(factories[0].createDebugAdapterTracker({ configuration: { name: 'other' } })).toBeUndefined();
            tracker = factories[0].createDebugAdapterTracker({ configuration });
            return started;
        },
    } as unknown as AttachDebugApi;
    return { api, tracker: () => tracker!, disposed: () => disposed, config: () => config };
}

const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('attachAndWaitForBreakpoints', () => {
    it('answers only after configurationDone was answered (the breakpoints are sent before it)', async () => {
        const debug = fakeDebug();
        let done = false;
        const result = attachAndWaitForBreakpoints(debug.api, undefined, { type: 'coreclr', request: 'attach', name: 'x', processId: 1 }).then(r => { done = true; return r; });
        await flush();
        expect(debug.config().processId).toBe(1);
        debug.tracker().onDidSendMessage?.({ type: 'event', event: 'initialized' });
        debug.tracker().onDidSendMessage?.({ type: 'response', command: 'attach' });
        await flush();
        expect(done).toBe(false);

        debug.tracker().onDidSendMessage?.({ type: 'response', command: 'configurationDone' });
        expect(await result).toBe(true);
        expect(debug.disposed()).toBe(1);
    });

    it('a session that ends before that does not keep the test run waiting', async () => {
        const debug = fakeDebug();
        const result = attachAndWaitForBreakpoints(debug.api, undefined, { type: 'coreclr', request: 'attach', name: 'x' });
        await flush();
        debug.tracker().onExit?.();
        expect(await result).toBe(true);
    });

    it('goes on after the time limit (a debugger without configurationDone)', async () => {
        vi.useFakeTimers();
        try {
            const debug = fakeDebug();
            const result = attachAndWaitForBreakpoints(debug.api, undefined, { type: 'coreclr', request: 'attach', name: 'x' }, 1000);
            await vi.advanceTimersByTimeAsync(1000);
            expect(await result).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it('a failed attach says false at once', async () => {
        const debug = fakeDebug(false);
        expect(await attachAndWaitForBreakpoints(debug.api, undefined, { type: 'coreclr', request: 'attach', name: 'x' })).toBe(false);
        expect(debug.disposed()).toBe(1);
    });
});
