// #105: F5 right after Set as Startup Project found no Startup configuration. VS Code reads launch.json again a moment after the
// extension writes it; until then F5 asks the debuggers for a configuration (the C# extension's "Required assets" question).
// Set as Startup Project resolves only once VS Code's own view of launch.json has the configuration.
const vs = {
    /** What VS Code's configuration of `launch` answers; undefined: a host that doesn't answer (the value is not an array) */
    configurations: undefined as unknown,
    compounds: undefined as unknown,
    asked: [] as Array<{ section: string; scope: unknown }>,
};
vi.mock('vscode', () => ({
    workspace: {
        getConfiguration: (section: string, scope: unknown) => {
            vs.asked.push({ section, scope });
            return { get: (key: string) => (key === 'configurations' ? vs.configurations : key === 'compounds' ? vs.compounds : undefined) };
        },
    },
}), { virtual: true });

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitForLaunchConfiguration } from '../../../../../services/debug/launch/launchReload';

describe('waitForLaunchConfiguration', () => {
    const folder = { uri: { fsPath: '/work' } } as never;

    beforeEach(() => {
        vi.useFakeTimers();
        Object.assign(vs, { configurations: [], compounds: [], asked: [] });
    });
    afterEach(() => vi.useRealTimers());

    const settled = (promise: Promise<unknown>) => {
        let done = false;
        void promise.then(() => { done = true; });
        return () => done;
    };

    it('resolves true once VS Code knows the configuration, not before', async () => {
        const wait = waitForLaunchConfiguration(folder, 'Startup', 5000);
        const done = settled(wait);
        await vi.advanceTimersByTimeAsync(1000);
        expect(done()).toBe(false);
        vs.configurations = [{ name: 'Attach' }, { name: 'Startup' }];
        await vi.advanceTimersByTimeAsync(100);
        expect(done()).toBe(true);
        expect(await wait).toBe(true);
        expect(vs.asked[0]).toEqual({ section: 'launch', scope: folder });
    });

    it('a compound of that name counts too (a multi-project startup profile)', async () => {
        vs.compounds = [{ name: 'Startup' }];
        expect(await waitForLaunchConfiguration(folder, 'Startup', 5000)).toBe(true);
    });

    it('gives up after the deadline (false), so Set as Startup Project never hangs', async () => {
        const wait = waitForLaunchConfiguration(folder, 'Startup', 2000);
        await vi.advanceTimersByTimeAsync(2100);
        expect(await wait).toBe(false);
    });

    it('does not wait where the configuration is not readable', async () => {
        vs.configurations = undefined;
        expect(await waitForLaunchConfiguration(folder, 'Startup', 5000)).toBe(false);
    });
});
