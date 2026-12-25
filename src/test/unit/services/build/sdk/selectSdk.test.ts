vi.mock('vscode', () => ({}), { virtual: true });
vi.mock('../../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { describe, expect, it, vi } from "vitest";

import * as path from 'path';
import { SelectSdkDeps, selectSdk } from '../../../../../services/build/sdk/selectSdk';

const folder = path.resolve('/repo/src');
const globalJson = path.join(folder, 'global.json');
const LIST = '8.0.416 [/usr/share/dotnet/sdk]\n10.0.114 [/usr/share/dotnet/sdk]\n11.0.101 [/usr/share/dotnet/sdk]\n';

interface Picks { items: any[]; options: any }

function setUp(files: Record<string, string>, answers: Array<(items: any[]) => any>, inUse: string | null = '11.0.101') {
    const picks: Picks[] = [];
    const said: string[] = [];
    let reloaded = 0;
    const deps: SelectSdkDeps = {
        solution: () => ({ folder, name: 'Shop.slnx' }),
        dotnet: async args => args[0] === '--list-sdks' ? LIST : inUse ?? undefined,
        exists: file => file in files,
        read: file => files[file],
        write: (file, text) => { files[file] = text; },
        remove: file => { delete files[file]; },
        pick: async (items, options) => { picks.push({ items, options }); return answers.shift()?.(items); },
        say: async (message, _error, ...buttons) => { said.push(message); return buttons[0]; },
        reloadWindow: async () => { reloaded++; },
    };
    return { deps, files, picks, said, reloaded: () => reloaded };
}
const byLabel = (label: string) => (items: any[]) => items.find(item => item.label === label);

describe('Select .NET SDK... (#176)', () => {
    it('lists the installed SDKs newest first, says none is pinned and which is in use', async () => {
        const { deps, picks } = setUp({}, [() => undefined]);
        await selectSdk(deps);
        expect(picks[0].items.map(item => item.label)).toEqual(['11.0.101', '10.0.114', '8.0.416']);
        expect(picks[0].items[0].description).toBe('in use');
        expect(picks[0].options).toEqual({ title: '.NET SDK for Shop.slnx', placeHolder: 'No global.json pins an SDK; 11.0.101 is in use, the newest installed' });
    });

    it('writes a new global.json next to the solution with the version and the roll-forward policy picked, and offers to reload', async () => {
        const { deps, files, picks, said, reloaded } = setUp({}, [byLabel('10.0.114'), byLabel('latestFeature')]);
        await selectSdk(deps);
        expect(picks[1].items.map(item => item.label)).toEqual(['latestFeature', 'latestPatch', 'patch', 'latestMinor', 'latestMajor', 'disable']);
        expect(picks[1].options.active.label).toBe('latestFeature');
        expect(JSON.parse(files[globalJson])).toEqual({ sdk: { version: '10.0.114', rollForward: 'latestFeature' } });
        expect(said).toEqual(['global.json pins the .NET SDK 10.0.114 (rollForward: latestFeature). Reload the window so that the C# extension uses it too.']);
        expect(reloaded()).toBe(1);
    });

    it('updates the global.json dotnet uses (one in a folder above), showing the current pin and policy', async () => {
        const above = path.join(path.dirname(folder), 'global.json');
        const { deps, files, picks } = setUp({ [above]: '{\n  "sdk": { "version": "10.0.114", "rollForward": "latestPatch" },\n  "test": { "runner": "Microsoft.Testing.Platform" }\n}\n' },
            [byLabel('11.0.101'), byLabel('disable')], '10.0.114');
        await selectSdk(deps);
        expect(picks[0].options.placeHolder).toBe(`${path.join('..', 'global.json')} pins 10.0.114 (rollForward: latestPatch); 10.0.114 is in use`);
        expect(picks[0].items.find((item: any) => item.label === '10.0.114').description).toBe('pinned in global.json, in use');
        expect(picks[1].options.active.label).toBe('latestPatch');
        expect(picks[1].items.find((item: any) => item.label === 'latestPatch').description).toBe('(current)');
        expect(JSON.parse(files[above])).toEqual({ sdk: { version: '11.0.101', rollForward: 'disable' }, test: { runner: 'Microsoft.Testing.Platform' } });
        expect(globalJson in files).toBe(false);
    });

    it('a pinned SDK that is not installed is listed first and said so', async () => {
        const { deps, picks } = setUp({ [globalJson]: '{ "sdk": { "version": "9.0.100" } }' }, [() => undefined], null);
        await selectSdk(deps);
        expect(picks[0].items[0]).toMatchObject({ label: '9.0.100', description: 'pinned in global.json, not installed' });
        expect(picks[0].options.placeHolder).toBe('global.json pins 9.0.100 (rollForward: patch), which is not installed');
    });

    it('No pin takes the pin out; a global.json with nothing else is removed', async () => {
        const kept = setUp({ [globalJson]: '{\n  "sdk": { "version": "10.0.114" },\n  "test": { "runner": "Microsoft.Testing.Platform" }\n}\n' }, [byLabel('No pin')]);
        await selectSdk(kept.deps);
        expect(JSON.parse(kept.files[globalJson])).toEqual({ test: { runner: 'Microsoft.Testing.Platform' } });
        expect(kept.said).toEqual(['global.json no longer pins a .NET SDK: dotnet now uses the newest SDK.']);

        const removed = setUp({ [globalJson]: '{ "sdk": { "version": "10.0.114", "rollForward": "latestFeature" } }' }, [byLabel('No pin')]);
        await selectSdk(removed.deps);
        expect(globalJson in removed.files).toBe(false);
        expect(removed.said).toEqual(['global.json was removed: it held only the SDK pin. dotnet now uses the newest SDK.']);
    });

    it('offers No pin only when something is pinned; Escape at either step writes nothing', async () => {
        const none = setUp({}, [() => undefined]);
        await selectSdk(none.deps);
        expect(none.picks[0].items.some((item: any) => item.clear)).toBe(false);
        const escaped = setUp({}, [byLabel('10.0.114'), () => undefined]);
        await selectSdk(escaped.deps);
        expect(escaped.files).toEqual({});
        expect(escaped.said).toEqual([]);
    });

    it('says so when dotnet lists no SDK, or global.json is broken', async () => {
        const noSdk = setUp({}, []);
        noSdk.deps.dotnet = async () => undefined;
        await selectSdk(noSdk.deps);
        expect(noSdk.said).toEqual(['No .NET SDK was found: dotnet --list-sdks listed none.']);
        const broken = setUp({ [globalJson]: '{ "sdk": ' }, []);
        await selectSdk(broken.deps);
        expect(broken.said).toEqual([`${globalJson} is not valid JSON; fix it first.`]);
        expect(broken.picks).toEqual([]);
    });
});
