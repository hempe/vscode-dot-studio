vi.mock('vscode', () => ({ window: {}, ProgressLocation: { Notification: 15 } }), { virtual: true });
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({ changePackageVersions: vi.fn() }));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { lookupPackageDetails: vi.fn() } }));
vi.mock('../../../../services/nuget/packageInstalledService', () => ({ PackageInstalledService: { getProjectPackagesListed: vi.fn() } }));

import { describe, expect, test, vi, type Mock } from "vitest";

import { sourceVersions, updateToLatest, UpdateToLatestHost } from '../../../../services/nuget/updateToLatest';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

const PROJECT = '/repo/Api/Api.csproj';

function host(currentVersion: string | undefined, versions: string[], options: { error?: string; results?: { success: boolean; message: string }[]; cancelled?: boolean } = {}) {
    const changes: { id: string; version: string; project: string }[] = [];
    const infos: string[] = [];
    const errors: string[] = [];
    const h: UpdateToLatestHost = {
        packages: async () => currentVersion === undefined ? [] : [
            { id: 'Serilog', currentVersion, projectPath: PROJECT, projectName: 'Api' },
            { id: 'Other', currentVersion: '1.0.0', projectPath: PROJECT, projectName: 'Api', transitivePackage: true },
        ],
        versions: async () => ({ versions, ...(options.error ? { error: options.error } : {}) }),
        change: async (id, version, project) => {
            changes.push({ id, version, project });
            return { cancelled: !!options.cancelled, results: options.results ?? [{ success: true, message: 'ok' }] };
        },
        progress: (_title, task) => task(new AbortController().signal),
        showInfo: message => infos.push(message),
        showError: message => errors.push(message),
    };
    return { h, changes, infos, errors };
}

describe('Update to Latest Version (#89)', () => {
    test('a stable version goes to the newest stable one, not a newer prerelease', async () => {
        const { h, changes, infos } = host('3.1.1', ['3.1.1', '4.0.0', '4.1.0-beta.1', '3.2.0']);
        expect(await updateToLatest(PROJECT, 'serilog', h)).toBe('updated');
        expect(changes).toEqual([{ id: 'serilog', version: '4.0.0', project: PROJECT }]);
        expect(infos).toEqual(['Updated serilog to 4.0.0 in Api.']);
    });

    test('a prerelease the project uses goes to the newest version, prereleases included', async () => {
        const { h, changes } = host('4.1.0-beta.1', ['4.0.0', '4.1.0-beta.1', '4.1.0-beta.2']);
        expect(await updateToLatest(PROJECT, 'Serilog', h)).toBe('updated');
        expect(changes.map(change => change.version)).toEqual(['4.1.0-beta.2']);
    });

    test('a prerelease with a newer stable version goes to the newer of both', async () => {
        const { h, changes } = host('4.1.0-beta.1', ['4.1.0-beta.1', '4.1.0', '4.2.0-rc.1']);
        await updateToLatest(PROJECT, 'Serilog', h);
        expect(changes.map(change => change.version)).toEqual(['4.2.0-rc.1']);
    });

    test('a range the project writes: the newest version inside it', async () => {
        const { h, changes } = host('[3.0,4.0)', ['3.0.0', '3.1.1', '4.0.0']);
        await updateToLatest(PROJECT, 'Serilog', h);
        expect(changes.map(change => change.version)).toEqual(['3.1.1']);
    });

    test('already the newest: says so and changes nothing', async () => {
        const { h, changes, infos } = host('4.0.0', ['3.1.1', '4.0.0', '4.1.0-beta.1']);
        expect(await updateToLatest(PROJECT, 'Serilog', h)).toBe('upToDate');
        expect(changes).toEqual([]);
        expect(infos).toEqual(['Serilog 4.0.0 is the latest version.']);
    });

    test('an exact version (Block Updates) is not changed: says how to allow updates', async () => {
        const { h, changes, infos } = host('[3.1.1]', ['3.1.1', '4.0.0']);
        expect(await updateToLatest(PROJECT, 'Serilog', h)).toBe('blocked');
        expect(changes).toEqual([]);
        expect(infos).toEqual(['Updates of Serilog are blocked: the project writes the exact version 3.1.1. Allow Updates in the NuGet Package Manager (Update...) lifts that.']);
    });

    test('not on any source: says so, with the reason when the sources failed', async () => {
        const none = host('3.1.1', []);
        expect(await updateToLatest(PROJECT, 'Serilog', none.h)).toBe('notFound');
        expect(none.errors).toEqual(['Serilog was not found on the package sources.']);
        const failed = host('3.1.1', [], { error: 'Local: 401 Unauthorized' });
        await updateToLatest(PROJECT, 'Serilog', failed.h);
        expect(failed.errors).toEqual(['Could not look up Serilog: Local: 401 Unauthorized']);
    });

    test('a package the project does not reference directly (or no longer): says so', async () => {
        expect(await updateToLatest(PROJECT, 'Other', host('1.0.0', ['2.0.0']).h)).toBe('notReferenced');
        const gone = host(undefined, ['2.0.0']);
        expect(await updateToLatest(PROJECT, 'Serilog', gone.h)).toBe('notReferenced');
        expect(gone.errors).toEqual(['Serilog is not referenced by Api.']);
    });

    test("the install fails: NuGet's reason; cancelled (the CPM question or Cancel): no message", async () => {
        const failed = host('3.1.1', ['4.0.0'], { results: [{ success: false, message: 'NU1301: Unable to load the service index' }] });
        expect(await updateToLatest(PROJECT, 'Serilog', failed.h)).toBe('failed');
        expect(failed.errors).toEqual(['Could not update Serilog: NU1301: Unable to load the service index']);
        const cancelled = host('3.1.1', ['4.0.0'], { cancelled: true, results: [] });
        expect(await updateToLatest(PROJECT, 'Serilog', cancelled.h)).toBe('cancelled');
        expect([...cancelled.infos, ...cancelled.errors]).toEqual([]);
    });
});

describe('sourceVersions', () => {
    test("every mapped source's versions together, each once", async () => {
        (PackageBrowseService.lookupPackageDetails as Mock).mockResolvedValue({
            package: { id: 'Serilog', currentVersion: '4.0.0', versions: ['3.1.1', '4.0.0'], sourceVersions: { Local: ['4.0.0', '4.1.0'], Org: ['3.1.1'] } },
            failures: [],
        });
        expect((await sourceVersions('Serilog')).versions.sort()).toEqual(['3.1.1', '4.0.0', '4.1.0']);
    });

    test('no package: no versions, with the reason', async () => {
        (PackageBrowseService.lookupPackageDetails as Mock).mockResolvedValue({ package: null, failures: [], error: 'offline' });
        expect(await sourceVersions('Serilog')).toEqual({ versions: [], error: 'offline' });
    });
});
