// The NuGet manager's requests on the host: data for the tabs, search, install, uninstall, update, consolidate, icons
const mockWindow = vi.hoisted(() => ({
    withProgress: vi.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    showInformationMessage: vi.fn(),
    showWarningMessage: vi.fn(),
    showErrorMessage: vi.fn(),
}));
vi.mock('vscode', () => ({ window: mockWindow, ProgressLocation: { Notification: 15 } }));
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetIncludePrerelease: () => false, nugetPackageSources: () => true } }));
const mockSolution: { active: unknown; folder: unknown } = { active: undefined, folder: undefined };
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => mockSolution.active, discoverAndInitializeSolution: vi.fn() },
}));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => mockSolution.folder }));
vi.mock('../../../../services/nuget/nugetManagerService', () => ({
    NuGetManagerService: {
        getSolutionNuGetData: vi.fn(), getProjectNuGetData: vi.fn(), searchPackages: vi.fn(), packageIcon: vi.fn(), packageReadme: vi.fn(),
    },
}));
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({
    changePackageVersions: vi.fn(), consolidatePackages: vi.fn(), uninstallPackages: vi.fn(),
}));
vi.mock('../../../../services/nuget/sourceManagement', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/sourceManagement')>('../../../../services/nuget/sourceManagement')),
    listManagedSources: vi.fn(async () => { throw new Error('no dotnet'); }),
    setSourceEnabled: vi.fn(async () => { throw new Error('locked config'); })
}));

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { SolutionService } from '../../../../services/solution/solutionService';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { changePackageVersions, consolidatePackages, uninstallPackages } from '../../../../services/nuget/centralPackageOperations';
import {
    cancelOperation, ensureActiveSolution, getNuGetData, getPackageDetails, getPackageIcon, getPackageReadme, handleBulkConsolidatePackages, handleBulkUpdatePackages,
    handleGetConsolidatePackages, handleInstallPackage, handleSearchPackages, handleSources, handleUninstallPackage,
} from '../../../../webview/providers/nuget/nugetMessageHandlers';

const manager = NuGetManagerService as unknown as Record<'getSolutionNuGetData' | 'getProjectNuGetData' | 'searchPackages' | 'packageIcon' | 'packageReadme', Mock>;
const discover = SolutionService.discoverAndInitializeSolution as Mock;
const change = changePackageVersions as Mock;
const consolidate = consolidatePackages as Mock;
const uninstall = uninstallPackages as Mock;

const solution = { type: 'solution' as const, target: '/repo/App.sln' };
const project = { type: 'project' as const, target: '/repo/App/App.csproj' };
const host = { update: vi.fn(async () => undefined) };
let webview: { postMessage: Mock };
const sent = (type: string) => webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === type);
const lastSent = (type: string) => sent(type).slice(-1)[0];

beforeEach(() => {
    vi.clearAllMocks();
    webview = { postMessage: vi.fn() };
    mockSolution.active = { solutionPath: '/repo/App.sln' };
    mockSolution.folder = undefined;
    mockWindow.withProgress.mockImplementation((_options: unknown, task: () => Promise<unknown>) => task());
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('ensureActiveSolution', () => {
    it('opens the solution of the workspace when the manager was restored before it', async () => {
        mockSolution.active = undefined;
        mockSolution.folder = { uri: { fsPath: '/repo' } };
        discover.mockResolvedValueOnce({ solutionPath: '/repo/App.sln' }).mockResolvedValueOnce(undefined);

        await ensureActiveSolution();
        await ensureActiveSolution();

        expect(discover).toHaveBeenCalledTimes(2);
    });

    it('does not look for a solution when one is open or the workspace has none', async () => {
        await ensureActiveSolution();
        mockSolution.active = undefined;
        await ensureActiveSolution();
        expect(discover).not.toHaveBeenCalled();
    });
});

describe('getNuGetData', () => {
    const data = {
        outdatedPackages: [{ id: 'Serilog' }],
        installedPackages: [{ id: 'Serilog', currentVersion: '3.0.0' }],
        transitivePackages: [{ id: 'System.Memory' }],
        projects: [{ name: 'App' }],
        projectPath: '/repo/App/App.csproj',
    };

    it('has nothing to show without a solution or project', async () => {
        expect(await getNuGetData(undefined, false)).toEqual({ projects: [], installedPackages: [], updatesAvailable: null });
    });

    it('shows the installed packages of the solution with their versions and its updates', async () => {
        manager.getSolutionNuGetData.mockResolvedValue(data);

        const result = await getNuGetData(solution, true);

        expect(manager.getSolutionNuGetData).toHaveBeenCalledWith('/repo/App.sln', true, {});
        expect(result.installedPackages).toEqual([{ id: 'Serilog', currentVersion: '3.0.0', version: '3.0.0' }]);
        expect(result.updatesAvailable).toEqual(data.outdatedPackages);
        expect(result.transitivePackages).toEqual(data.transitivePackages);
        expect(result.projectPath).toBeUndefined();
    });

    it('shows the packages of one project and names the project', async () => {
        manager.getProjectNuGetData.mockResolvedValue(data);

        const result = await getNuGetData(project, false);

        expect(manager.getProjectNuGetData).toHaveBeenCalledWith('/repo/App/App.csproj', false, {});
        expect(result.projectPath).toBe('/repo/App/App.csproj');
        expect(result.installedPackages?.[0]).toMatchObject({ version: '3.0.0' });
    });

    it('shows an empty manager when the data cannot be read', async () => {
        manager.getSolutionNuGetData.mockRejectedValue(new Error('restore failed'));
        expect(await getNuGetData(solution, false)).toEqual({});
    });
});

describe('handleSearchPackages', () => {
    it('answers with the packages found in the chosen source', async () => {
        manager.searchPackages.mockResolvedValue([{ id: 'Serilog' }]);

        await handleSearchPackages({ type: 'searchPackages', payload: { query: 'serilog', source: 'nuget.org' } } as any, webview as any);

        expect(manager.searchPackages).toHaveBeenCalledWith('serilog', { source: 'nuget.org' });
        expect(lastSent('searchResults').payload).toEqual({ searchResults: [{ id: 'Serilog' }] });
    });

    it('answers with no results and the reason when the search fails', async () => {
        manager.searchPackages.mockRejectedValue(new Error('401 Unauthorized'));

        await handleSearchPackages({ type: 'searchPackages', payload: { query: 'serilog' } } as any, webview as any);

        expect(lastSent('searchResults').payload).toEqual({ searchResults: [], error: '401 Unauthorized' });
    });
});

describe('handleGetConsolidatePackages', () => {
    it('lists the packages to consolidate for the solution', async () => {
        manager.getSolutionNuGetData.mockResolvedValue({ consolidatePackages: [{ id: 'Serilog' }] });
        await handleGetConsolidatePackages(webview as any, solution, false);
        expect(lastSent('consolidatePackages').payload).toEqual({ consolidatePackages: [{ id: 'Serilog' }] });
    });

    it('has nothing to consolidate in a single project, or when the data cannot be read', async () => {
        await handleGetConsolidatePackages(webview as any, project, false);
        manager.getSolutionNuGetData.mockRejectedValue(new Error('restore failed'));
        await handleGetConsolidatePackages(webview as any, solution, false);
        expect(sent('consolidatePackages').map(message => message.payload)).toEqual([{ consolidatePackages: [] }, { consolidatePackages: [] }]);
    });
});

describe('handleInstallPackage', () => {
    const install = (projects: string[] | undefined, extra: object = {}) => (({
        type: 'installPackage',
        payload: { package: { id: 'Serilog' }, version: '4.0.0', projects, includePrerelease: false, ...extra }
    }) as any);

    it('refuses an install without a project chosen', async () => {
        await handleInstallPackage(install([]), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('No projects selected for installation');
        expect(change).not.toHaveBeenCalled();
    });

    it('#116: passes the frameworks of the chosen framework rows', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleInstallPackage(install(['/repo/Lib.csproj'], { frameworks: { '/repo/Lib.csproj': ['net10.0'] } }), webview as any, solution, host);
        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0', projects: ['/repo/Lib.csproj'], frameworks: { '/repo/Lib.csproj': ['net10.0'] } }],
            'shared', undefined, expect.any(AbortSignal));
    });

    it('installs the version in the chosen projects, tells so, refreshes the manager and ends the loading state', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });

        await handleInstallPackage(install(['/repo/A.csproj', '/repo/B.csproj']), webview as any, solution, host);

        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0', projects: ['/repo/A.csproj', '/repo/B.csproj'] }], 'shared', undefined, expect.any(AbortSignal));
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully installed Serilog@4.0.0 in 2 project(s)');
        expect(host.update).toHaveBeenCalledWith(webview, solution, false);
        expect(lastSent('installComplete').payload).toEqual({ success: true, packageId: 'Serilog' });
    });

    it('passes on "set for this project only"', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleInstallPackage(install(['/repo/A.csproj'], { versionScope: 'project' }), webview as any, project, host);
        expect(change.mock.calls[0][1]).toBe('project');
    });

    it('tells about the projects where the install failed', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }, { success: false }] });

        await handleInstallPackage(install(['/repo/A.csproj', '/repo/B.csproj']), webview as any, solution, host);

        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Installed Serilog@4.0.0, with errors');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to install Serilog in 1 project(s). Check logs for details.');
        expect(lastSent('installComplete').payload.success).toBe(true);
    });

    it('says why the install failed when the result says (a feed that cannot be reached names itself)', async () => {
        const why = 'Error installing Serilog: NU1301: Unable to load the service index for source http://feed/v3/index.json.';
        change.mockResolvedValue({ cancelled: false, results: [{ success: false, message: why }, { success: false, message: why }] });

        await handleInstallPackage(install(['/repo/A.csproj', '/repo/B.csproj']), webview as any, solution, host);

        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith(`Failed to install Serilog in 2 project(s): ${why}`);
    });

    it('changes nothing and refreshes nothing when the user cancels', async () => {
        change.mockResolvedValue({ cancelled: true, results: [] });

        await handleInstallPackage(install(['/repo/A.csproj']), webview as any, solution, host);

        expect(host.update).not.toHaveBeenCalled();
        expect(lastSent('installComplete').payload).toEqual({ success: false, packageId: 'Serilog' });
    });

    it('shows the error and ends the loading state when the install throws', async () => {
        change.mockRejectedValue(new Error('dotnet crashed'));

        await handleInstallPackage(install(['/repo/A.csproj']), webview as any, solution, host);

        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to install package: dotnet crashed');
        expect(lastSent('installComplete').payload).toEqual({ success: false, packageId: 'Serilog' });
    });
});

describe('handleUninstallPackage', () => {
    const remove = (projects: string[] | undefined) => (({
        type: 'uninstallPackage',
        payload: { package: { id: 'Serilog' }, projects, includePrerelease: true }
    }) as any);

    it('refuses an uninstall without a project chosen', async () => {
        await handleUninstallPackage(remove(undefined), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('No projects selected for uninstallation');
        expect(uninstall).not.toHaveBeenCalled();
    });

    it('uninstalls from the chosen projects, tells which failed and refreshes the manager', async () => {
        uninstall.mockResolvedValue({ cancelled: false, results: [{ success: true }, { success: false }] });

        await handleUninstallPackage(remove(['/repo/A.csproj', '/repo/B.csproj']), webview as any, solution, host);

        expect(uninstall).toHaveBeenCalledWith('Serilog', ['/repo/A.csproj', '/repo/B.csproj'], undefined, expect.any(AbortSignal));
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully uninstalled Serilog from 1 project(s)');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to uninstall Serilog from 1 project(s). Check logs for details.');
        expect(host.update).toHaveBeenCalledWith(webview, solution, true);
        expect(lastSent('uninstallComplete').payload).toEqual({ success: true, packageId: 'Serilog' });
    });

    it('#116: passes the frameworks of the chosen framework rows', async () => {
        uninstall.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleUninstallPackage({ ...remove(['/repo/Lib.csproj']), payload: { ...remove(['/repo/Lib.csproj']).payload, frameworks: { '/repo/Lib.csproj': ['net8.0'] } } },
            webview as any, solution, host);
        expect(uninstall).toHaveBeenCalledWith('Serilog', ['/repo/Lib.csproj'], undefined, expect.any(AbortSignal), { '/repo/Lib.csproj': ['net8.0'] });
    });

    it('says why the uninstall failed when the result says', async () => {
        uninstall.mockResolvedValue({ cancelled: false, results: [{ success: false, message: 'Error uninstalling Serilog: the project file is read-only' }] });
        await handleUninstallPackage(remove(['/repo/A.csproj']), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to uninstall Serilog from 1 project(s): Error uninstalling Serilog: the project file is read-only');
    });

    it('changes nothing when the user cancels', async () => {
        uninstall.mockResolvedValue({ cancelled: true, results: [] });
        await handleUninstallPackage(remove(['/repo/A.csproj']), webview as any, solution, host);
        expect(host.update).not.toHaveBeenCalled();
        expect(lastSent('uninstallComplete').payload).toEqual({ success: false, packageId: 'Serilog' });
    });

    it('shows the error and ends the loading state when the uninstall throws', async () => {
        uninstall.mockRejectedValue(new Error('file locked'));
        await handleUninstallPackage(remove(['/repo/A.csproj']), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to uninstall package: file locked');
        expect(lastSent('uninstallComplete').payload).toEqual({ success: false, packageId: 'Serilog' });
    });
});

describe('handleBulkUpdatePackages', () => {
    const update = (packages: unknown[], includePrerelease = false) => (({
        type: 'bulkUpdatePackages',
        payload: { packages, includePrerelease }
    }) as any);
    const serilog = { id: 'Serilog', versions: ['3.0.0', '4.0.0', '5.0.0-beta'], projects: [{ path: '/repo/A.csproj' }, { path: '/repo/B.csproj' }] };

    it('warns when no package is chosen', async () => {
        await handleBulkUpdatePackages(update([]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('No packages selected for update');
        expect(change).not.toHaveBeenCalled();
    });

    it('updates each package to its newest stable version in the projects that have it', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });

        await handleBulkUpdatePackages(update([serilog, { id: 'NoVersions', versions: [], projects: [{ path: '/repo/A.csproj' }] }]), webview as any, solution, host);

        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0', projects: ['/repo/A.csproj', '/repo/B.csproj'] }], 'shared', undefined, expect.any(AbortSignal));
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully updated 1 packages');
        expect(host.update).toHaveBeenCalled();
        expect(lastSent('bulkUpdateComplete').payload).toEqual({ success: true });
    });

    it('takes a prerelease when prereleases are shown, and only the open project in a project manager', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleBulkUpdatePackages(update([serilog], true), webview as any, project, host);
        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '5.0.0-beta', projects: ['/repo/App/App.csproj'] }], 'shared', undefined, expect.any(AbortSignal));
    });

    it('skips a project whose version is blocked ([3.0.0]) and keeps a range\'s project inside it, as Visual Studio offers', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        const versions = ['3.0.0', '3.5.0', '4.0.0'];
        const inProject = (path: string, currentVersion: string) => ({ path, packages: [{ id: 'serilog', currentVersion }] });
        const mixed = {
            id: 'Serilog', currentVersion: '3.0.0', versions,
            projects: [inProject('/repo/A.csproj', '[3.0.0]'), inProject('/repo/B.csproj', '[3.0.0,4.0.0)'), inProject('/repo/C.csproj', '3.0.0')],
        };

        await handleBulkUpdatePackages(update([mixed, { id: 'Pinned', currentVersion: '[1.0.0]', versions: ['1.0.0', '2.0.0'] }]), webview as any, solution, host);

        expect(change).toHaveBeenCalledWith([
            { id: 'Serilog', version: '3.5.0', projects: ['/repo/B.csproj'] },
            { id: 'Serilog', version: '4.0.0', projects: ['/repo/C.csproj'] },
        ], 'shared', undefined, expect.any(AbortSignal));
    });

    // #171: Update Patch / Update Minor take the newest version of at most that size, per project from the version it writes
    it('with a size, each project goes to the newest version of at most that size, and one without such an update is left out', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        const inProject = (path: string, currentVersion: string) => ({ path, packages: [{ id: 'Serilog', currentVersion }] });
        const mixed = {
            id: 'Serilog', currentVersion: '3.0.0', versions: ['3.0.0', '3.0.2', '3.1.0', '3.1.4', '4.0.0'],
            projects: [inProject('/repo/A.csproj', '3.0.0'), inProject('/repo/B.csproj', '3.1.0'), inProject('/repo/C.csproj', '4.0.0')],
        };
        const sized = (size: string) => (({
            type: 'bulkUpdatePackages',
            payload: { packages: [mixed], includePrerelease: false, size }
        }) as any);

        await handleBulkUpdatePackages(sized('patch'), webview as any, solution, host);
        expect(change).toHaveBeenLastCalledWith([
            { id: 'Serilog', version: '3.0.2', projects: ['/repo/A.csproj'] },
            { id: 'Serilog', version: '3.1.4', projects: ['/repo/B.csproj'] },
        ], 'shared', undefined, expect.any(AbortSignal));

        await handleBulkUpdatePackages(sized('minor'), webview as any, solution, host);
        expect(change).toHaveBeenLastCalledWith([{ id: 'Serilog', version: '3.1.4', projects: ['/repo/A.csproj', '/repo/B.csproj'] }], 'shared', undefined, expect.any(AbortSignal));
    });

    it('#116: a project that references the package per framework: each framework\'s version on its own, a blocked one stays', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        const rows = [{ frameworks: ['net48'], version: '[3.0.0]' }, { frameworks: ['net8.0'], version: '3.0.0' }, { frameworks: ['net10.0'], version: '3.5.0' }, { frameworks: ['net9.0'] }];
        const lib = { path: '/repo/Lib.csproj', packages: [{ id: 'Serilog', currentVersion: '[3.0.0]', frameworkRows: rows }] };
        await handleBulkUpdatePackages(update([{ ...serilog, projects: [lib, { path: '/repo/A.csproj' }] }]), webview as any, solution, host);
        expect(change).toHaveBeenCalledWith([
            { id: 'Serilog', version: '4.0.0', projects: ['/repo/Lib.csproj', '/repo/A.csproj'], frameworks: { '/repo/Lib.csproj': ['net8.0', 'net10.0'] } },
        ], 'shared', undefined, expect.any(AbortSignal));
    });

    it('in a project manager the package\'s own version counts: blocked, it is not updated', async () => {
        change.mockResolvedValue({ cancelled: false, results: [] });
        await handleBulkUpdatePackages(update([{ ...serilog, currentVersion: '[3.0.0]' }]), webview as any, project, host);
        expect(change).toHaveBeenCalledWith([], 'shared', undefined, expect.any(AbortSignal));
    });

    it('tells when some or all updates failed', async () => {
        change.mockResolvedValueOnce({ cancelled: false, results: [{ success: true }, { success: false }] })
            .mockResolvedValueOnce({ cancelled: false, results: [{ success: false }, { success: false }] });
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('Updated 1 packages, 1 failed');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to update all 2 packages');
    });

    it('says why updates failed when the results say', async () => {
        change.mockResolvedValueOnce({ cancelled: false, results: [{ success: true }, { success: false, message: 'NU1301: Company did not answer' }] })
            .mockResolvedValueOnce({ cancelled: false, results: [{ success: false, message: 'NU1301: Company did not answer' }, { success: false, message: 'NU1301: Company did not answer' }] });
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('Updated 1 packages, 1 failed: NU1301: Company did not answer');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to update all 2 packages: NU1301: Company did not answer');
    });

    it('refreshes nothing when the user cancels', async () => {
        change.mockResolvedValue({ cancelled: true, results: [] });
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        expect(host.update).not.toHaveBeenCalled();
        expect(lastSent('bulkUpdateComplete').payload).toEqual({ success: false });
    });

    it('shows the error when the update throws', async () => {
        change.mockRejectedValue(new Error('props file locked'));
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Error updating packages: props file locked');
        expect(lastSent('bulkUpdateComplete').payload).toEqual({ success: false, error: 'props file locked' });
    });
});

describe('handleBulkConsolidatePackages', () => {
    const consolidateCmd = (packages: unknown[], includePrerelease = false) => (({
        type: 'bulkConsolidatePackages',
        payload: { packages, includePrerelease }
    }) as any);
    const serilog = { id: 'Serilog', currentVersion: '3.0.0', versions: ['3.0.0', '4.0.0', '5.0.0-rc.1'] };

    beforeEach(() => { manager.getSolutionNuGetData.mockResolvedValue({ consolidatePackages: [] }); });

    it('warns when no package is chosen', async () => {
        await handleBulkConsolidatePackages(consolidateCmd([]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('No packages selected for consolidation');
    });

    it('refuses to consolidate in a single project', async () => {
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, project, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('Consolidation needs the solution, not a single project');
        expect(consolidate).not.toHaveBeenCalled();
        expect(lastSent('bulkConsolidateComplete').payload).toEqual({ success: false });
    });

    it('consolidates each package on its newest version, else the one it has, and refreshes every tab', async () => {
        consolidate.mockResolvedValue({ cancelled: false, results: [{ success: true }, { success: true }] });

        await handleBulkConsolidatePackages(consolidateCmd([serilog, { id: 'Local', currentVersion: '1.2.0', versions: [] }]), webview as any, solution, host);

        expect(consolidate).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0' }, { id: 'Local', version: '1.2.0' }], undefined, expect.any(AbortSignal));
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully consolidated 2 packages');
        expect(sent('consolidatePackages')).toHaveLength(1);
        expect(host.update).toHaveBeenCalled();
        expect(lastSent('bulkConsolidateComplete').payload).toEqual({ success: true });
    });

    it('takes a prerelease when prereleases are shown', async () => {
        consolidate.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleBulkConsolidatePackages(consolidateCmd([serilog], true), webview as any, solution, host);
        expect(consolidate).toHaveBeenCalledWith([{ id: 'Serilog', version: '5.0.0-rc.1' }], undefined, expect.any(AbortSignal));
    });

    it('tells when some or all failed', async () => {
        consolidate.mockResolvedValueOnce({ cancelled: false, results: [{ success: true }, { success: false }] })
            .mockResolvedValueOnce({ cancelled: false, results: [{ success: false }] });
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('Consolidated 1 packages, 1 failed');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to consolidate all 1 packages');
    });

    it('says why consolidating failed when the results say', async () => {
        consolidate.mockResolvedValueOnce({ cancelled: false, results: [{ success: false, message: 'NU1301: Company did not answer' }] });
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to consolidate all 1 packages: NU1301: Company did not answer');
    });

    it('does not refresh the Installed tab when the user cancels', async () => {
        consolidate.mockResolvedValue({ cancelled: true, results: [] });
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        expect(host.update).not.toHaveBeenCalled();
        expect(lastSent('bulkConsolidateComplete').payload).toEqual({ success: false });
    });

    it('shows the error when consolidating throws', async () => {
        consolidate.mockRejectedValue(new Error('props file locked'));
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Error consolidating packages: props file locked');
        expect(lastSent('bulkConsolidateComplete').payload).toEqual({ success: false, error: 'props file locked' });
    });
});

describe('package icon and README', () => {
    it('send what the manager reads from the package\'s source, with the source a search result names', async () => {
        manager.packageIcon.mockResolvedValue('https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/icon');
        manager.packageReadme.mockResolvedValue('data:text/markdown;charset=utf-8;base64,IyBIaQ==');

        await getPackageIcon('Serilog', '4.0.0', webview as any, 'nuget.org');
        await getPackageReadme('Company.Core', '1.0.0', webview as any);

        expect(manager.packageIcon).toHaveBeenCalledWith('Serilog', '4.0.0', 'nuget.org');
        expect(manager.packageReadme).toHaveBeenCalledWith('Company.Core', '1.0.0', undefined);
        expect(lastSent('packageIcon').payload).toEqual({ packageId: 'Serilog', version: '4.0.0', iconUri: 'https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/icon' });
        expect(lastSent('packageReadme').payload).toEqual({ packageId: 'Company.Core', version: '1.0.0', readmeUrl: 'data:text/markdown;charset=utf-8;base64,IyBIaQ==' });
    });

    it('are none when the source has none, or the sources cannot be read', async () => {
        manager.packageIcon.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('broken config'));
        manager.packageReadme.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('broken config'));

        for (let i = 0; i < 2; i++) {
            await getPackageIcon('Company.Core', '1.0.0', webview as any);
            await getPackageReadme('Company.Core', '1.0.0', webview as any);
        }

        expect(sent('packageIcon').map(message => message.payload.iconUri)).toEqual([null, null]);
        expect(sent('packageReadme').map(message => message.payload.readmeUrl)).toEqual([null, null]);
    });
});

describe('the details of one package (#224)', () => {
    it('sends the feeds\' fields of the package, or null when no feed has it or the lookup fails', async () => {
        const lookup = vi.spyOn(PackageBrowseService, 'getPackageDetails')
            .mockResolvedValueOnce({ id: 'Serilog', currentVersion: '4.0.0', description: 'Logging', authors: ['Serilog'], sourceName: 'nuget.org', versions: ['4.0.0'] } as any)
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(new Error('feed down'));
        await getPackageDetails('Serilog', webview as any);
        await getPackageDetails('Nope', webview as any);
        await getPackageDetails('Down', webview as any);

        expect(lookup).toHaveBeenCalledWith('Serilog');
        expect(sent('packageDetails').map(message => message.payload)).toEqual([
            { packageId: 'Serilog', details: { description: 'Logging', authors: ['Serilog'], sourceName: 'nuget.org', versions: ['4.0.0'] } },
            { packageId: 'Nope', details: null },
            { packageId: 'Down', details: null },
        ]);
        lookup.mockRestore();
    });
});

describe('handleSources', () => {
    it('answers with the problem and an empty list when changing a source fails and the list cannot be read', async () => {
        await handleSources({ type: 'setSourceEnabled', payload: { name: 'Company', enabled: true } } as any, webview as any);
        expect(lastSent('packageSources').payload).toEqual({ sources: [], error: 'locked config' });
    });
});

// #198: an install, update, uninstall or consolidation can be cancelled: in its progress notification or in the manager
describe('Cancel of a package operation', () => {
    const install = { type: 'installPackage', payload: { package: { id: 'Serilog' }, version: '4.0.0', projects: ['/repo/A.csproj'], includePrerelease: false } } as any;
    /** withProgress as VS Code runs it: a token whose Cancel the test presses */
    const progressWithCancel = () => {
        const listeners: (() => void)[] = [];
        mockWindow.withProgress.mockImplementation(((_options: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) =>
            task({}, { onCancellationRequested: (listener: () => void) => { listeners.push(listener); return { dispose: () => undefined }; } })) as any);
        return () => listeners.forEach(listener => listener());
    };
    /** Until the operation runs and listens for its Cancel (a polling wait with a deadline) */
    const running = async (operation: Mock, calls = 1) => {
        const deadline = Date.now() + 5000;
        while (operation.mock.calls.length < calls && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        expect(operation.mock.calls.length).toBeGreaterThanOrEqual(calls);
    };
    /** changePackageVersions that waits for its signal (a restore on a feed that never answers) and then says it stopped */
    const waitsForCancel = (operation: Mock) => operation.mockImplementation((...args: unknown[]) => new Promise(resolve => {
        const signal = args.find(arg => arg instanceof AbortSignal) as AbortSignal;
        signal.addEventListener('abort', () => resolve({ cancelled: true, stopped: true, results: [] }));
    }));

    it('the progress notification of an install has Cancel; Cancel stops it, says so and shows the lists as they are', async () => {
        const press = progressWithCancel();
        waitsForCancel(change);

        const done = handleInstallPackage(install, webview as any, solution, host);
        await running(change);
        expect(mockWindow.withProgress.mock.calls[0][0]).toEqual({ location: 15, title: 'Installing Serilog...', cancellable: true });
        press();
        await done;

        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Installing Serilog was cancelled; the project files are as they were.');
        expect(mockWindow.showErrorMessage).not.toHaveBeenCalled();
        expect(host.update).toHaveBeenCalledWith(webview, solution, false);
        expect(lastSent('installComplete').payload).toEqual({ success: false, packageId: 'Serilog', cancelled: true });
    });

    it('the manager\'s Cancel stops the operation it runs', async () => {
        waitsForCancel(change);
        const done = handleInstallPackage(install, webview as any, solution, host);
        await running(change);

        cancelOperation(webview);
        await done;

        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Installing Serilog was cancelled; the project files are as they were.');
        // Nothing runs any more: another Cancel does nothing
        expect(() => cancelOperation(webview)).not.toThrow();
    });

    it('an update, an uninstall and a consolidation say they were cancelled', async () => {
        waitsForCancel(change);
        waitsForCancel(uninstall);
        waitsForCancel(consolidate);
        const update = handleBulkUpdatePackages({ type: 'bulkUpdatePackages', payload: { packages: [{ id: 'Serilog', currentVersion: '3.0.0', versions: ['4.0.0'], projects: [{ path: '/repo/A.csproj' }] }], includePrerelease: false } } as any, webview as any, solution, host);
        await running(change);
        cancelOperation(webview);
        await update;
        const removal = handleUninstallPackage({ type: 'uninstallPackage', payload: { package: { id: 'Serilog' }, projects: ['/repo/A.csproj'], includePrerelease: false } } as any, webview as any, solution, host);
        await running(uninstall);
        cancelOperation(webview);
        await removal;
        manager.getSolutionNuGetData.mockResolvedValue({ consolidatePackages: [] });
        const consolidation = handleBulkConsolidatePackages({ type: 'bulkConsolidatePackages', payload: { packages: [{ id: 'Serilog', currentVersion: '3.0.0', versions: ['4.0.0'] }], includePrerelease: false } } as any, webview as any, solution, host);
        await running(consolidate);
        cancelOperation(webview);
        await consolidation;

        expect(mockWindow.showInformationMessage.mock.calls.map(call => call[0])).toEqual([
            'The update was cancelled; the project files are as they were.',
            'Uninstalling Serilog was cancelled; the project files are as they were.',
            'Consolidating was cancelled; the project files are as they were.',
        ]);
        expect(lastSent('bulkUpdateComplete').payload).toEqual({ success: false, cancelled: true });
        expect(lastSent('uninstallComplete').payload).toEqual({ success: false, packageId: 'Serilog', cancelled: true });
        expect(lastSent('bulkConsolidateComplete').payload).toMatchObject({ success: false, cancelled: true });
    });
});
