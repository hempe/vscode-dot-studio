vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }));

import { afterEach, describe, expect, it, vi } from "vitest";

import { vscodeHost } from '../../../../services/nuget/centralPackageOperations';
import { PackageOperationsService } from '../../../../services/nuget/packageOperationsService';

describe('vscodeHost.install', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('adds the package without a restore: the operations restore once for all the projects they changed', async () => {
        const install = vi.spyOn(PackageOperationsService, 'installPackage').mockResolvedValue({ success: true, message: 'ok' });
        await vscodeHost.install('/repo/App/App.csproj', 'Serilog', '4.0.0');
        expect(install).toHaveBeenCalledWith({ packageId: 'Serilog', version: '4.0.0', projectPath: '/repo/App/App.csproj', noRestore: true }, undefined);
    });
});

describe('cliFailureReason', async () => {
    const { cliFailureReason } = await vi.importActual<typeof import('../../../../services/nuget/dotnetCli')>('../../../../services/nuget/dotnetCli') as typeof import('../../../../services/nuget/dotnetCli');

    it('gives the error line of the output: the CLI prints it to stdout, the exception only says "Command failed"', () => {
        const error = Object.assign(new Error('Command failed: dotnet add X.csproj package Acme.RuleSet --no-restore\n'), {
            stdout: "info : Adding PackageReference for package 'Acme.RuleSet' into project 'X.csproj'.\nwarn : --no-restore flag was used.\nerror: Error while performing Update for package 'Acme.RuleSet'. Cannot edit items in imported files - \n",
            stderr: '',
        });
        expect(cliFailureReason(error)).toBe("Error while performing Update for package 'Acme.RuleSet'. Cannot edit items in imported files");
    });

    it('keeps the code of an MSBuild style error, and falls back to the first line of the message', () => {
        expect(cliFailureReason({ stdout: 'error NU1101: Unable to find package Foo. No packages exist with this id in source(s): nuget.org', message: 'x' }))
            .toBe('NU1101: Unable to find package Foo. No packages exist with this id in source(s): nuget.org');
        expect(cliFailureReason(new Error('spawn dotnet ENOENT\nmore'))).toBe('spawn dotnet ENOENT');
        expect(cliFailureReason(undefined)).toBe('Unknown error');
    });

    it('finds the NuGet error of a restore, which names the source that failed (after the project path)', () => {
        const error = Object.assign(new Error('Command failed: dotnet add App.csproj package Feed.Lib'), {
            stdout: 'info : Restoring packages for /w/App/App.csproj...\n/w/App/App.csproj : error NU1301: Unable to load the service index for source http://127.0.0.1:1/v3/index.json.\n',
        });
        expect(cliFailureReason(error)).toBe('NU1301: Unable to load the service index for source http://127.0.0.1:1/v3/index.json.');
    });

    it('says that a command stopped for taking too long was stopped, not only "Command failed" (a feed that never answers)', () => {
        const error = Object.assign(new Error('Command failed: dotnet add /w/App/App.csproj package Feed.Lib --version 2.0.0'), {
            killed: true, signal: 'SIGTERM', cmd: 'dotnet add /w/App/App.csproj package Feed.Lib --version 2.0.0', stdout: 'info : Restoring packages for /w/App/App.csproj...\n',
        });
        expect(cliFailureReason(error)).toBe('dotnet add did not finish in time and was stopped; a package source may not be answering.');
    });
});
