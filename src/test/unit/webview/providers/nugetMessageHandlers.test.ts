// The NuGet manager's requests on the host: data for the tabs, search, install, uninstall, update, consolidate, icons
const mockWindow = {
    withProgress: jest.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    showInformationMessage: jest.fn(),
    showWarningMessage: jest.fn(),
    showErrorMessage: jest.fn(),
};
jest.mock('vscode', () => ({ window: mockWindow, ProgressLocation: { Notification: 15 } }), { virtual: true });
jest.mock('../../../../services/shared/settings', () => ({ Settings: { nugetIncludePrerelease: () => false, nugetPackageSources: () => true } }));
const mockSolution: { active: unknown; folder: unknown } = { active: undefined, folder: undefined };
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => mockSolution.active, discoverAndInitializeSolution: jest.fn() },
}));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => mockSolution.folder }));
jest.mock('../../../../services/nuget/nugetManagerService', () => ({
    NuGetManagerService: {
        getSolutionNuGetData: jest.fn(), getProjectNuGetData: jest.fn(), searchPackages: jest.fn(), usesNuGetOrg: jest.fn(), folderReadme: jest.fn(),
    },
}));
jest.mock('../../../../services/nuget/centralPackageOperations', () => ({
    changePackageVersions: jest.fn(), consolidatePackages: jest.fn(), uninstallPackages: jest.fn(),
}));
jest.mock('../../../../services/nuget/sourceManagement', () => ({
    ...jest.requireActual('../../../../services/nuget/sourceManagement'),
    listManagedSources: jest.fn(async () => { throw new Error('no dotnet'); }),
    setSourceEnabled: jest.fn(async () => { throw new Error('locked config'); }),
}));

import { SolutionService } from '../../../../services/solution/solutionService';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { changePackageVersions, consolidatePackages, uninstallPackages } from '../../../../services/nuget/centralPackageOperations';
import {
    ensureActiveSolution, getNuGetData, getPackageIcon, getPackageReadme, handleBulkConsolidatePackages, handleBulkUpdatePackages,
    handleGetConsolidatePackages, handleInstallPackage, handleSearchPackages, handleSources, handleUninstallPackage,
} from '../../../../webview/providers/nuget/nugetMessageHandlers';

const manager = NuGetManagerService as unknown as Record<'getSolutionNuGetData' | 'getProjectNuGetData' | 'searchPackages' | 'usesNuGetOrg' | 'folderReadme', jest.Mock>;
const discover = SolutionService.discoverAndInitializeSolution as jest.Mock;
const change = changePackageVersions as jest.Mock;
const consolidate = consolidatePackages as jest.Mock;
const uninstall = uninstallPackages as jest.Mock;

const solution = { type: 'solution' as const, target: '/repo/App.sln' };
const project = { type: 'project' as const, target: '/repo/App/App.csproj' };
const host = { update: jest.fn(async () => undefined) };
let webview: { postMessage: jest.Mock };
const sent = (type: string) => webview.postMessage.mock.calls.map(([message]) => message).filter(message => message.type === type);
const lastSent = (type: string) => sent(type).slice(-1)[0];

beforeEach(() => {
    jest.clearAllMocks();
    webview = { postMessage: jest.fn() };
    mockSolution.active = { solutionPath: '/repo/App.sln' };
    mockSolution.folder = undefined;
    mockWindow.withProgress.mockImplementation((_options: unknown, task: () => Promise<unknown>) => task());
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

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
    const install = (projects: string[] | undefined, extra: object = {}) => ({
        type: 'installPackage', payload: { package: { id: 'Serilog' }, version: '4.0.0', projects, includePrerelease: false, ...extra },
    }) as any;

    it('refuses an install without a project chosen', async () => {
        await handleInstallPackage(install([]), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('No projects selected for installation');
        expect(change).not.toHaveBeenCalled();
    });

    it('installs the version in the chosen projects, tells so, refreshes the manager and ends the loading state', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });

        await handleInstallPackage(install(['/repo/A.csproj', '/repo/B.csproj']), webview as any, solution, host);

        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0', projects: ['/repo/A.csproj', '/repo/B.csproj'] }], 'shared');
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
    const remove = (projects: string[] | undefined) => ({
        type: 'uninstallPackage', payload: { package: { id: 'Serilog' }, projects, includePrerelease: true },
    }) as any;

    it('refuses an uninstall without a project chosen', async () => {
        await handleUninstallPackage(remove(undefined), webview as any, solution, host);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('No projects selected for uninstallation');
        expect(uninstall).not.toHaveBeenCalled();
    });

    it('uninstalls from the chosen projects, tells which failed and refreshes the manager', async () => {
        uninstall.mockResolvedValue({ cancelled: false, results: [{ success: true }, { success: false }] });

        await handleUninstallPackage(remove(['/repo/A.csproj', '/repo/B.csproj']), webview as any, solution, host);

        expect(uninstall).toHaveBeenCalledWith('Serilog', ['/repo/A.csproj', '/repo/B.csproj']);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully uninstalled Serilog from 1 project(s)');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to uninstall Serilog from 1 project(s). Check logs for details.');
        expect(host.update).toHaveBeenCalledWith(webview, solution, true);
        expect(lastSent('uninstallComplete').payload).toEqual({ success: true, packageId: 'Serilog' });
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
    const update = (packages: unknown[], includePrerelease = false) => ({ type: 'bulkUpdatePackages', payload: { packages, includePrerelease } }) as any;
    const serilog = { id: 'Serilog', versions: ['3.0.0', '4.0.0', '5.0.0-beta'], projects: [{ path: '/repo/A.csproj' }, { path: '/repo/B.csproj' }] };

    it('warns when no package is chosen', async () => {
        await handleBulkUpdatePackages(update([]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('No packages selected for update');
        expect(change).not.toHaveBeenCalled();
    });

    it('updates each package to its newest stable version in the projects that have it', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });

        await handleBulkUpdatePackages(update([serilog, { id: 'NoVersions', versions: [], projects: [{ path: '/repo/A.csproj' }] }]), webview as any, solution, host);

        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0', projects: ['/repo/A.csproj', '/repo/B.csproj'] }]);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully updated 1 packages');
        expect(host.update).toHaveBeenCalled();
        expect(lastSent('bulkUpdateComplete').payload).toEqual({ success: true });
    });

    it('takes a prerelease when prereleases are shown, and only the open project in a project manager', async () => {
        change.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleBulkUpdatePackages(update([serilog], true), webview as any, project, host);
        expect(change).toHaveBeenCalledWith([{ id: 'Serilog', version: '5.0.0-beta', projects: ['/repo/App/App.csproj'] }]);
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
        ]);
    });

    it('in a project manager the package\'s own version counts: blocked, it is not updated', async () => {
        change.mockResolvedValue({ cancelled: false, results: [] });
        await handleBulkUpdatePackages(update([{ ...serilog, currentVersion: '[3.0.0]' }]), webview as any, project, host);
        expect(change).toHaveBeenCalledWith([]);
    });

    it('tells when some or all updates failed', async () => {
        change.mockResolvedValueOnce({ cancelled: false, results: [{ success: true }, { success: false }] })
            .mockResolvedValueOnce({ cancelled: false, results: [{ success: false }, { success: false }] });
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        await handleBulkUpdatePackages(update([serilog]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('Updated 1 packages, 1 failed');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to update all 2 packages');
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
    const consolidateCmd = (packages: unknown[], includePrerelease = false) => ({ type: 'bulkConsolidatePackages', payload: { packages, includePrerelease } }) as any;
    const serilog = { id: 'Serilog', currentVersion: '3.0.0', versions: ['3.0.0', '4.0.0', '5.0.0-rc.1'] };

    beforeEach(() => manager.getSolutionNuGetData.mockResolvedValue({ consolidatePackages: [] }));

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

        expect(consolidate).toHaveBeenCalledWith([{ id: 'Serilog', version: '4.0.0' }, { id: 'Local', version: '1.2.0' }]);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('Successfully consolidated 2 packages');
        expect(sent('consolidatePackages')).toHaveLength(1);
        expect(host.update).toHaveBeenCalled();
        expect(lastSent('bulkConsolidateComplete').payload).toEqual({ success: true });
    });

    it('takes a prerelease when prereleases are shown', async () => {
        consolidate.mockResolvedValue({ cancelled: false, results: [{ success: true }] });
        await handleBulkConsolidatePackages(consolidateCmd([serilog], true), webview as any, solution, host);
        expect(consolidate).toHaveBeenCalledWith([{ id: 'Serilog', version: '5.0.0-rc.1' }]);
    });

    it('tells when some or all failed', async () => {
        consolidate.mockResolvedValueOnce({ cancelled: false, results: [{ success: true }, { success: false }] })
            .mockResolvedValueOnce({ cancelled: false, results: [{ success: false }] });
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        await handleBulkConsolidatePackages(consolidateCmd([serilog]), webview as any, solution, host);
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith('Consolidated 1 packages, 1 failed');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Failed to consolidate all 1 packages');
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
    it('point at nuget.org, in lower case, when nuget.org is a source', async () => {
        manager.usesNuGetOrg.mockResolvedValue(true);

        await getPackageIcon('Serilog', '4.0.0', webview as any);
        await getPackageReadme('Serilog', '4.0.0', webview as any);

        expect(lastSent('packageIcon').payload).toEqual({ packageId: 'Serilog', version: '4.0.0', iconUri: 'https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/icon' });
        expect(lastSent('packageReadme').payload).toEqual({ packageId: 'Serilog', version: '4.0.0', readmeUrl: 'https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/readme' });
    });

    it('are not shown when nuget.org is not a source, or the sources cannot be read', async () => {
        manager.usesNuGetOrg.mockResolvedValueOnce(false).mockResolvedValueOnce(false)
            .mockRejectedValueOnce(new Error('broken config')).mockRejectedValueOnce(new Error('broken config'));

        for (let i = 0; i < 2; i++) {
            await getPackageIcon('Company.Core', '1.0.0', webview as any);
            await getPackageReadme('Company.Core', '1.0.0', webview as any);
        }

        expect(sent('packageIcon').map(message => message.payload.iconUri)).toEqual([null, null]);
        expect(sent('packageReadme').map(message => message.payload.readmeUrl)).toEqual([null, null]);
    });
});

describe('the README of a package from a local folder source', () => {
    it('is read from the package and sent as a data: URL, before nuget.org\'s', async () => {
        manager.usesNuGetOrg.mockResolvedValue(true);
        manager.folderReadme.mockResolvedValue('# Contoso.Core\n\nÄrger? 中文');
        await getPackageReadme('Contoso.Core', '1.1.0', webview as any);
        const url: string = lastSent('packageReadme').payload.readmeUrl;
        expect(url.startsWith('data:text/markdown;charset=utf-8;base64,')).toBe(true);
        expect(Buffer.from(url.split(',')[1], 'base64').toString('utf8')).toBe('# Contoso.Core\n\nÄrger? 中文');
        expect(manager.folderReadme).toHaveBeenCalledWith('Contoso.Core', '1.1.0');
    });

    it('falls back to nuget.org when no folder has it, also when reading the folders fails', async () => {
        manager.usesNuGetOrg.mockResolvedValue(true);
        manager.folderReadme.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('EACCES'));
        await getPackageReadme('Serilog', '4.0.0', webview as any);
        await getPackageReadme('Serilog', '4.0.0', webview as any);
        expect(sent('packageReadme').map(message => message.payload.readmeUrl)).toEqual([
            'https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/readme', 'https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/readme']);
    });
});

describe('handleSources', () => {
    it('answers with the problem and an empty list when changing a source fails and the list cannot be read', async () => {
        await handleSources({ type: 'setSourceEnabled', payload: { name: 'Company', enabled: true } } as any, webview as any);
        expect(lastSent('packageSources').payload).toEqual({ sources: [], error: 'locked config' });
    });
});
