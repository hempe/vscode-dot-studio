vi.mock('vscode', () => ({ window: {}, ProgressLocation: { Notification: 15 } }), { virtual: true });
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({ changePackageVersions: vi.fn() }));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { lookupPackageDetails: vi.fn(), searchPackages: vi.fn() } }));

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { addPackage, AddPackageHost, PackageItem, packageItems, SEARCH_DELAY_MS, searchPackage, SearchPick, versionItems } from '../../../../services/nuget/addPackage';
import type { NuGetPackage } from '../../../../types/nuget';

const PROJECT = '/repo/Api/Api.csproj';

/** A quick pick that records what the search shows; `type`, `accept` and `hide` act as the user */
function fakePick() {
    const listeners: { value?: (v: string) => void; accept?: () => void; hide?: () => void } = {};
    const pick: SearchPick & { selected: PackageItem[]; disposed: boolean } = {
        title: undefined, placeholder: undefined, value: '', items: [], busy: false, matchOnDescription: false, matchOnDetail: false,
        selected: [], disposed: false,
        get selectedItems() { return this.selected; },
        onDidChangeValue: listener => { listeners.value = listener; },
        onDidAccept: listener => { listeners.accept = listener; },
        onDidHide: listener => { listeners.hide = listener; },
        show: () => undefined,
        // As VS Code's: disposing a visible quick pick hides it, and onDidHide fires at once
        dispose() { if (!this.disposed) { this.disposed = true; listeners.hide?.(); } },
    };
    return {
        pick,
        type: (value: string) => { pick.value = value; listeners.value?.(value); },
        accept: (item?: PackageItem) => { pick.selected = item ? [item] : []; listeners.accept?.(); },
        hide: () => listeners.hide?.(),
    };
}

const pkg = (id: string, version: string, description = ''): NuGetPackage => ({ id, currentVersion: version, description });
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

describe('Add Package... search (#91)', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    test('searches after a pause in typing, only the last text, and lists id, latest version and description', async () => {
        const fake = fakePick();
        const search = vi.fn(async (query: string) => [pkg(`${query}.Core`, '2.0.0', 'The  core\npackage')]);
        const chosen = searchPackage({ createPick: () => fake.pick, search }, 'Api', 300);
        expect(fake.pick.title).toBe('Add Package to Api');
        fake.type('S');
        fake.type('Se');
        fake.type('Ser');
        expect(fake.pick.busy).toBe(true);
        vi.advanceTimersByTime(299);
        expect(search).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        await flush();
        expect(search.mock.calls).toEqual([['Ser']]);
        expect(fake.pick.busy).toBe(false);
        expect(fake.pick.items).toEqual([{ id: 'Ser.Core', label: 'Ser.Core', description: '2.0.0', detail: 'The core package', alwaysShow: true }]);
        fake.accept(fake.pick.items[0]);
        expect((await chosen)?.id).toBe('Ser.Core');
        expect(fake.pick.disposed).toBe(true);
    });

    test('an older answer that comes after a newer search is dropped', async () => {
        const fake = fakePick();
        const answers: ((found: NuGetPackage[]) => void)[] = [];
        const search = vi.fn(() => new Promise<NuGetPackage[]>(resolve => answers.push(resolve)));
        void searchPackage({ createPick: () => fake.pick, search }, 'Api', 300);
        fake.type('Ser');
        vi.advanceTimersByTime(300);
        fake.type('Serilog');
        vi.advanceTimersByTime(300);
        answers[1]([pkg('Serilog', '4.0.0')]);
        await flush();
        answers[0]([pkg('Serious', '1.0.0')]);
        await flush();
        expect(fake.pick.items.map(item => item.id)).toEqual(['Serilog']);
    });

    test('fewer than 2 characters: no search, nothing listed', () => {
        const fake = fakePick();
        const search = vi.fn(async () => [pkg('X', '1.0.0')]);
        void searchPackage({ createPick: () => fake.pick, search }, 'Api', 300);
        fake.type('S');
        vi.advanceTimersByTime(1000);
        expect(search).not.toHaveBeenCalled();
        expect(fake.pick.items).toEqual([]);
        expect(fake.pick.busy).toBe(false);
    });

    test('nothing found or the search failed: a row says so, Enter on it picks nothing', async () => {
        const fake = fakePick();
        const search = vi.fn(async (query: string) => { if (query === 'zzz') return []; throw new Error('Local did not answer within 30 s'); });
        const chosen = searchPackage({ createPick: () => fake.pick, search }, 'Api', 300);
        fake.type('zzz');
        vi.advanceTimersByTime(300);
        await flush();
        expect(fake.pick.items.map(item => item.label)).toEqual(['No package found for "zzz"']);
        fake.type('boom');
        vi.advanceTimersByTime(300);
        await flush();
        expect(fake.pick.items.map(item => item.label)).toEqual(['Search failed: Local did not answer within 30 s']);
        fake.accept(fake.pick.items[0]);
        expect(fake.pick.disposed).toBe(false);
        fake.hide();
        expect(await chosen).toBeUndefined();
    });
});

describe('packageItems', () => {
    test("a row shows the newest stable version, also when the feed's answer names a prerelease as its version", () => {
        const [row] = packageItems([{ ...pkg('Humanizer.Core', '3.0.0-beta.1'), versions: ['2.14.1', '3.0.0-beta.1', '2.13.0'] }]);
        expect(row.description).toBe('2.14.1');
        expect(packageItems([{ ...pkg('Only.Pre', '1.0.0-rc.1'), versions: ['1.0.0-rc.1'] }])[0].description).toBe('1.0.0-rc.1');
    });
});

describe('versionItems', () => {
    test('the newest first; the newest stable one marked Latest stable, prereleases marked', () => {
        const { items, latestStable } = versionItems(['1.0.0', '2.0.0', '2.1.0-beta.1', '1.5.0', '2.0.0']);
        expect(items.map(item => [item.label, item.description])).toEqual([
            ['2.1.0-beta.1', 'Prerelease'], ['2.0.0', 'Latest stable'], ['1.5.0', undefined], ['1.0.0', undefined],
        ]);
        expect(latestStable?.version).toBe('2.0.0');
    });

    test('only prereleases: none is Latest stable', () => {
        expect(versionItems(['1.0.0-rc.1']).latestStable).toBeUndefined();
    });
});

describe('Add Package... (#91)', () => {
    function host(options: { versions?: string[]; error?: string; pickVersion?: string; results?: { success: boolean; message: string }[] } = {}) {
        const installs: [string, string, string][] = [];
        const infos: string[] = [];
        const errors: string[] = [];
        let shown: string[] = [];
        const fake = fakePick();
        const h: AddPackageHost = {
            createPick: () => {
                // The user types, the list fills, Enter on Serilog
                setTimeout(() => {
                    fake.type('Serilog');
                    setTimeout(() => fake.accept({ id: 'Serilog', label: 'Serilog' }), SEARCH_DELAY_MS + 50);
                }, 0);
                return fake.pick;
            },
            search: async () => [pkg('Serilog', '4.0.0')],
            versions: async () => ({ versions: options.versions ?? ['3.1.1', '4.0.0', '4.1.0-dev.1'], ...(options.error ? { error: options.error } : {}) }),
            pickVersion: async items => {
                shown = items.map(item => item.version);
                const version = options.pickVersion === undefined ? items[0] : items.find(item => item.version === options.pickVersion);
                return version;
            },
            change: async (id, version, project) => { installs.push([id, version, project]); return { cancelled: false, results: options.results ?? [{ success: true, message: 'ok' }] }; },
            progress: (_title, task) => task(new AbortController().signal),
            showInfo: message => infos.push(message),
            showError: message => errors.push(message),
        };
        return { h, installs, infos, errors, shown: () => shown };
    }

    test('picks the package, then the version (the newest stable one first), installs it into the project', async () => {
        const run = host();
        expect(await addPackage(PROJECT, run.h)).toBe('installed');
        expect(run.shown()).toEqual(['4.0.0', '4.1.0-dev.1', '3.1.1']);
        expect(run.installs).toEqual([['Serilog', '4.0.0', PROJECT]]);
        expect(run.infos).toEqual(['Installed Serilog 4.0.0 in Api.']);
    });

    test('another version picked: that one', async () => {
        const run = host({ pickVersion: '4.1.0-dev.1' });
        await addPackage(PROJECT, run.h);
        expect(run.installs).toEqual([['Serilog', '4.1.0-dev.1', PROJECT]]);
    });

    test('the version list closed: nothing installed', async () => {
        const run = host({ pickVersion: 'none' });
        expect(await addPackage(PROJECT, run.h)).toBe('closed');
        expect(run.installs).toEqual([]);
    });

    test('no versions (the sources failed): says why', async () => {
        const run = host({ versions: [], error: 'Local: 401' });
        expect(await addPackage(PROJECT, run.h)).toBe('notFound');
        expect(run.errors).toEqual(['Could not look up Serilog: Local: 401']);
    });

    test("the install fails: NuGet's reason", async () => {
        const run = host({ results: [{ success: false, message: 'NU1100: Unable to resolve' }] });
        expect(await addPackage(PROJECT, run.h)).toBe('failed');
        expect(run.errors).toEqual(['Could not install Serilog: NU1100: Unable to resolve']);
    });
});
