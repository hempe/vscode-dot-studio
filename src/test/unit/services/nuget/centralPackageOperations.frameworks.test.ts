import { afterEach, beforeEach, describe, expect, test, vi, type Mocked } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ window: { showWarningMessage: vi.fn() } }), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { OperationsHost, changePackageVersions, consolidatePackages, uninstallPackages } from '../../../../services/nuget/centralPackageOperations';
import { ProjectState } from '../../../../services/nuget/centralPackagePlan';
import { ProjectPackages, parseMsbuildPackages } from '../../../../services/nuget/centralPackages';

const fixture = path.resolve(__dirname, '../../../../__fixtures__/multi-target-packages');

/** #116: a multi-targeted project whose references are written per framework keeps them so through Install, Update, Uninstall and Consolidate */
describe('package operations on references per target framework', () => {
    let root: string;
    const csproj = (name: string) => path.join(root, name, `${name}.csproj`);
    const read = (file: string) => fs.readFileSync(file, 'utf8');
    let lib: string;

    /** As MSBuild evaluates the projects: Lib for its first framework (net8.0) */
    const states = (): ProjectState[] => {
        const state = (name: string, references: object[], frameworks: string[]): ProjectState => ({
            name, path: csproj(name), frameworks, packages: parseMsbuildPackages(JSON.stringify({
                Properties: { ManagePackageVersionsCentrally: 'false', TargetFrameworks: frameworks.join(';') },
                Items: { PackageReference: references.map(reference => ({ DefiningProjectFullPath: csproj(name), ...reference })) },
            }), csproj(name)) as ProjectPackages,
        });
        return [
            state('App', [{ Identity: 'Serilog', Version: '4.0.0' }], ['net10.0']),
            state('Lib', [{ Identity: 'Newtonsoft.Json', Version: '13.0.1' }, { Identity: 'Serilog', Version: '3.1.1' }, { Identity: 'Polly', Version: '8.0.0' }], ['net8.0', 'net10.0']),
        ];
    };

    let host: Mocked<OperationsHost>;
    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'per-framework-')));
        fs.cpSync(fixture, root, { recursive: true });
        lib = read(csproj('Lib'));
        host = {
            ask: vi.fn(),
            states: vi.fn().mockImplementation(async () => states()),
            install: vi.fn().mockResolvedValue({ success: true, message: 'installed' }),
            uninstall: vi.fn().mockResolvedValue({ success: true, message: 'uninstalled' }),
            restore: vi.fn().mockResolvedValue({ success: true, message: 'restored' }),
            solutionPath: vi.fn().mockReturnValue(path.join(root, 'MultiTarget.slnx')),
            reevaluate: vi.fn().mockResolvedValue(undefined),
        };
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    test('Update for one framework edits that framework\'s reference, not dotnet add package; restores and evaluates Lib', async () => {
        const outcome = await changePackageVersions([{ id: 'Serilog', version: '4.0.0', projects: [csproj('Lib')], frameworks: { [csproj('Lib')]: ['net8.0'] } }], 'shared', host);
        expect(outcome.cancelled).toBe(false);
        expect(read(csproj('Lib'))).toBe(lib.replace('"Serilog" Version="3.1.1"', '"Serilog" Version="4.0.0"'));
        expect(host.install).not.toHaveBeenCalled();
        expect(host.restore).toHaveBeenCalledWith(csproj('Lib'));
        expect(host.reevaluate).toHaveBeenCalledWith([csproj('Lib')]);
    });

    test('Update without frameworks (the Updates tab, a whole project) sets each framework\'s reference and adds none', async () => {
        await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Lib')] }], 'shared', host);
        expect(read(csproj('Lib'))).toBe(lib.replace('"Polly" Version="8.0.0"', '"Polly" Version="8.2.0"'));
        expect(host.install).not.toHaveBeenCalled();
    });

    test('Install for a framework without the package goes into that framework\'s ItemGroup; another project still goes through dotnet add package', async () => {
        await changePackageVersions([{ id: 'Polly', version: '8.0.0', projects: [csproj('Lib'), csproj('App')], frameworks: { [csproj('Lib')]: ['NET10.0'] } }], 'shared', host);
        expect(read(csproj('Lib'))).toBe(lib.replace('    <PackageReference Include="Serilog" Version="4.0.0" />\n',
            '    <PackageReference Include="Serilog" Version="4.0.0" />\n    <PackageReference Include="Polly" Version="8.0.0" />\n'));
        expect(host.install).toHaveBeenCalledTimes(1);
        expect(host.install.mock.calls[0].slice(0, 3)).toEqual([csproj('App'), 'Polly', '8.0.0']);
        // Two projects changed: one restore of the solution
        expect(host.restore).toHaveBeenCalledWith(path.join(root, 'MultiTarget.slnx'));
    });

    test('a package that is the same for every framework goes through dotnet add package as before', async () => {
        await changePackageVersions([{ id: 'Newtonsoft.Json', version: '13.0.3', projects: [csproj('Lib')], frameworks: { [csproj('Lib')]: ['net8.0'] } }], 'shared', host);
        expect(host.install.mock.calls[0].slice(0, 3)).toEqual([csproj('Lib'), 'Newtonsoft.Json', '13.0.3']);
        expect(read(csproj('Lib'))).toBe(lib);
    });

    test('Uninstall for one framework takes only its reference out', async () => {
        const outcome = await uninstallPackages('Serilog', [csproj('Lib')], host, undefined, { [csproj('Lib')]: ['net8.0'] });
        expect(outcome.cancelled).toBe(false);
        expect(read(csproj('Lib'))).toBe(lib.replace('    <PackageReference Include="Serilog" Version="3.1.1" />\n', ''));
        expect(host.uninstall).not.toHaveBeenCalled();
        expect(host.restore).toHaveBeenCalledWith(csproj('Lib'));
    });

    test('Uninstall for a framework without the package removes nothing (not the whole project)', async () => {
        await uninstallPackages('Polly', [csproj('Lib')], host, undefined, { [csproj('Lib')]: ['net10.0'] });
        expect(host.uninstall).not.toHaveBeenCalled();
        expect(read(csproj('Lib'))).toBe(lib);
    });

    test('Uninstall for every framework that has it is dotnet remove package, as for any project', async () => {
        await uninstallPackages('Serilog', [csproj('Lib')], host, undefined, { [csproj('Lib')]: ['net8.0', 'net10.0'] });
        expect(host.uninstall.mock.calls[0].slice(0, 2)).toEqual([csproj('Lib'), 'Serilog']);
        expect(read(csproj('Lib'))).toBe(lib);
        await uninstallPackages('Serilog', [csproj('Lib')], host);
        expect(host.uninstall).toHaveBeenCalledTimes(2);
    });

    test('Consolidate leaves a project with per-framework versions as it is', async () => {
        // App has 4.0.0, Lib 3.1.1 for net8.0 (its evaluated version) and 4.0.0 for net10.0: only App is changed
        await consolidatePackages([{ id: 'Serilog', version: '4.0.0' }], host);
        expect(host.install).not.toHaveBeenCalled();
        expect(read(csproj('Lib'))).toBe(lib);
        await consolidatePackages([{ id: 'Serilog', version: '3.1.1' }], host);
        expect(host.install).toHaveBeenCalledTimes(1);
        expect(host.install.mock.calls[0].slice(0, 3)).toEqual([csproj('App'), 'Serilog', '3.1.1']);
        expect(read(csproj('Lib'))).toBe(lib);
    });
});
