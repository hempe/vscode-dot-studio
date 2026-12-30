vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/nuget/dotnetCli', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/dotnetCli')>('../../../../services/nuget/dotnetCli')),
    execDotnet: vi.fn()
}));
vi.mock('../../../../services/nuget/feedAuth', () => ({ reportRejectedInOutput: vi.fn() }));
vi.mock('../../../../services/nuget/staleAssetsCache', () => ({ guardAssetsCaches: vi.fn() }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: vi.fn() } }));

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { execDotnet } from '../../../../services/nuget/dotnetCli';
import { reportRejectedInOutput } from '../../../../services/nuget/feedAuth';
import { PackageOperationsService } from '../../../../services/nuget/packageOperationsService';
import { guardAssetsCaches } from '../../../../services/nuget/staleAssetsCache';
import { SolutionService } from '../../../../services/solution/solutionService';

const run = execDotnet as Mock;
const ok = (stdout = '', stderr = '') => run.mockResolvedValueOnce({ stdout, stderr });
const fail = (message: string, extra: Record<string, string> = {}) => run.mockRejectedValueOnce(Object.assign(new Error(message), extra));

beforeEach(() => { run.mockReset(); (guardAssetsCaches as Mock).mockReset(); (SolutionService.getActiveSolution as Mock).mockReset(); (reportRejectedInOutput as Mock).mockReset(); PackageOperationsService.busyRetryWaitsMs = [0, 0, 0]; });
const BUSY = { stdout: "error: The process cannot access the file 'C:\\w\\App.csproj' because it is being used by another process.", stderr: '' };

describe('PackageOperationsService', () => {
    describe('installPackage', () => {
        it('runs dotnet add package with the version, source, prerelease and no-restore options', async () => {
            ok('info : PackageReference for package added');
            const result = await PackageOperationsService.installPackage({ projectPath: '/w/App.csproj', packageId: 'Serilog', version: '4.0.0', source: 'birs', prerelease: true, noRestore: true });

            expect(run.mock.calls[0][0]).toEqual(['add', '/w/App.csproj', 'package', 'Serilog', '--version', '4.0.0', '--source', 'birs', '--prerelease', '--no-restore']);
            expect(result).toMatchObject({ success: true, packageId: 'Serilog', version: '4.0.0', projectPath: '/w/App.csproj', message: 'Successfully installed Serilog version 4.0.0' });
        });

        it('is a success when the output only mentions "error" (a folder named error-pages)', async () => {
            ok('Restored /w/error-pages/App.csproj');
            expect((await PackageOperationsService.installPackage({ projectPath: '/w/App.csproj', packageId: 'X' })).success).toBe(true);
        });

        it('reports a failing command with its message, and lets the feed-auth hint see the output', async () => {
            fail('Command failed: dotnet add', { stdout: 'x', stderr: 'error NU1301: Unable to load the service index' });
            const result = await PackageOperationsService.installPackage({ projectPath: '/w/App.csproj', packageId: 'X' });

            expect(result).toMatchObject({ success: false, packageId: 'X', projectPath: '/w/App.csproj' });
            // the reason from the CLI's output, not only "Command failed"
            expect(result.message).toBe('Error installing X: NU1301: Unable to load the service index');
            expect((reportRejectedInOutput as Mock).mock.calls[0][0]).toContain('NU1301');
        });
    });

    describe('uninstallPackage', () => {
        it('runs dotnet remove package', async () => {
            ok();
            expect(await PackageOperationsService.uninstallPackage('/w/App.csproj', 'Serilog')).toMatchObject({ success: true, message: 'Successfully uninstalled Serilog' });
            expect(run.mock.calls[0][0]).toEqual(['remove', '/w/App.csproj', 'package', 'Serilog']);
        });

        it('reports a failure', async () => {
            fail('boom');
            expect(await PackageOperationsService.uninstallPackage('/w/App.csproj', 'Serilog')).toMatchObject({ success: false, message: 'Error uninstalling Serilog: boom' });
        });

        it('reports the reason from the CLI\'s output, not only "Command failed" (the log "Check logs for details" points to)', async () => {
            for (let i = 0; i <= PackageOperationsService.busyRetryWaitsMs.length; i++) {
                fail('Command failed: dotnet remove /w/App.csproj package Serilog', { stdout: 'error: The project file could not be loaded. The process cannot access the file because it is being used by another process.', stderr: '' });
            }
            expect((await PackageOperationsService.uninstallPackage('/w/App.csproj', 'Serilog')).message)
                .toBe('Error uninstalling Serilog: The project file could not be loaded. The process cannot access the file because it is being used by another process.');
        });
    });

    describe('a project file another process holds open (Windows: our own dotnet list, an MSBuild evaluation)', () => {
        it('runs dotnet remove again until the file is free', async () => {
            fail('Command failed: dotnet remove', BUSY);
            fail('Command failed: dotnet remove', BUSY);
            ok();
            expect(await PackageOperationsService.uninstallPackage('C:\\w\\App.csproj', 'Serilog')).toMatchObject({ success: true });
            expect(run).toHaveBeenCalledTimes(3);
        });

        it('runs dotnet add again too', async () => {
            fail('Command failed: dotnet add', BUSY);
            ok();
            expect((await PackageOperationsService.installPackage({ projectPath: 'C:\\w\\App.csproj', packageId: 'Serilog' })).success).toBe(true);
            expect(run).toHaveBeenCalledTimes(2);
        });

        it('gives up after its waits and reports the reason', async () => {
            for (let i = 0; i < 4; i++) fail('Command failed: dotnet remove', BUSY);
            const result = await PackageOperationsService.uninstallPackage('C:\\w\\App.csproj', 'Serilog');
            expect(result.success).toBe(false);
            expect(result.message).toContain('being used by another process');
            expect(run).toHaveBeenCalledTimes(4);
        });

        it('does not run again for another failure or a Cancel', async () => {
            fail('Command failed: dotnet remove', { stdout: 'error: There are no package references in the project', stderr: '' });
            expect((await PackageOperationsService.uninstallPackage('/w/App.csproj', 'Serilog')).success).toBe(false);
            run.mockRejectedValueOnce(Object.assign(new Error('Command cancelled'), { cancelled: true, ...BUSY }));
            expect(await PackageOperationsService.uninstallPackage('/w/App.csproj', 'Serilog')).toMatchObject({ cancelled: true });
            expect(run).toHaveBeenCalledTimes(2);
        });
    });

    describe('restorePackages', () => {
        it('succeeds when the command does, whatever the output says', async () => {
            ok('error-pages\nRestore succeeded in 1s');
            expect(await PackageOperationsService.restorePackages('/w/App.sln')).toMatchObject({ success: true, message: 'Successfully restored packages for App.sln' });
            expect(run.mock.calls[0][0]).toEqual(['restore', '/w/App.sln']);
        });

        // The C# server's design-time build of the edited project file may write its assets cache after this restore (SDK bug)
        it('checks the assets caches of the restored project afterwards, from the time the restore started', async () => {
            ok();
            const before = Date.now();
            await PackageOperationsService.restorePackages('/w/App/App.csproj');
            expect(guardAssetsCaches).toHaveBeenCalledTimes(1);
            const [projects, since] = (guardAssetsCaches as Mock).mock.calls[0];
            expect(projects).toEqual(['/w/App/App.csproj']);
            expect(since).toBeGreaterThanOrEqual(before);
            expect(since).toBeLessThanOrEqual(Date.now());
        });

        it('a restored solution: the open solution\'s projects; another solution, a failed or cancelled restore: nothing', async () => {
            (SolutionService.getActiveSolution as Mock).mockReturnValue({ solutionPath: '/w/App.sln', projects: new Map([['a', { projectPath: '/w/A/A.csproj' }], ['b', { projectPath: '/w/B/B.csproj' }]]) });
            ok();
            await PackageOperationsService.restorePackages('/w/App.sln');
            expect((guardAssetsCaches as Mock).mock.calls[0][0]).toEqual(['/w/A/A.csproj', '/w/B/B.csproj']);
            ok();
            await PackageOperationsService.restorePackages('/w/Other.sln');
            fail('boom');
            await PackageOperationsService.restorePackages('/w/App/App.csproj');
            expect(guardAssetsCaches).toHaveBeenCalledTimes(1);
        });

        it('reports a command that fails, with its message', async () => {
            fail('error NU1101: Unable to find package');
            expect(await PackageOperationsService.restorePackages('/w/App.sln')).toMatchObject({ success: false, message: 'Error restoring packages: error NU1101: Unable to find package' });
        });

        it('says which source failed (NuGet\'s line after the project path), not "Command failed: dotnet restore ..."', async () => {
            fail('Command failed: dotnet restore /w/App.sln', { stdout: '  Determining projects to restore...\n/w/App/App.csproj : error NU1301: Unable to load the service index for source http://127.0.0.1:5/v3/index.json. [/w/App.sln]\n' });
            expect((await PackageOperationsService.restorePackages('/w/App.sln')).message)
                .toBe('Error restoring packages: NU1301: Unable to load the service index for source http://127.0.0.1:5/v3/index.json. [/w/App.sln]');
        });

        it('says that a restore stopped at its time limit was stopped (a feed that never answers)', async () => {
            fail('Command failed: dotnet restore /w/App.sln', { killed: true, cmd: 'dotnet restore /w/App.sln', stdout: '  Determining projects to restore...\n' } as never);
            expect((await PackageOperationsService.restorePackages('/w/App.sln')).message)
                .toBe('Error restoring packages: dotnet restore did not finish in time and was stopped; a package source may not be answering.');
        });
    });

    // #198: Cancel passes its signal to dotnet; a cancelled command is a result that says so, not a failure with a reason
    describe('with a Cancel', () => {
        const cancelled = () => run.mockRejectedValueOnce(Object.assign(new Error('Command cancelled: dotnet restore'), { cancelled: true, stdout: '', stderr: '' }));

        it('hands the signal to dotnet', async () => {
            const signal = new AbortController().signal;
            ok(); ok(); ok();
            await PackageOperationsService.installPackage({ projectPath: '/w/App.csproj', packageId: 'X', version: '1.0.0' }, signal);
            await PackageOperationsService.uninstallPackage('/w/App.csproj', 'X', signal);
            await PackageOperationsService.restorePackages('/w/App.sln', signal);
            expect(run.mock.calls.map(call => call[1].signal)).toEqual([signal, signal, signal]);
        });

        it('a cancelled install, uninstall or restore answers cancelled', async () => {
            cancelled(); cancelled(); cancelled();
            const signal = new AbortController().signal;
            expect(await PackageOperationsService.installPackage({ projectPath: '/w/App.csproj', packageId: 'X' }, signal)).toMatchObject({ success: false, cancelled: true });
            expect(await PackageOperationsService.uninstallPackage('/w/App.csproj', 'X', signal)).toMatchObject({ success: false, cancelled: true });
            expect(await PackageOperationsService.restorePackages('/w/App.sln', signal)).toMatchObject({ success: false, cancelled: true });
        });
    });
});
