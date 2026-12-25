import { afterEach, beforeEach, describe, expect, test, vi, type Mocked } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ window: { showWarningMessage: vi.fn() } }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { OperationsHost, changePackageVersions, consolidatePackages, setUpdatesBlocked, uninstallPackages } from '../../../../services/nuget/centralPackageOperations';
import { ProjectState } from '../../../../services/nuget/centralPackagePlan';
import { ProjectPackages, parseMsbuildPackages } from '../../../../services/nuget/centralPackages';

const fixture = path.resolve(__dirname, '../../../../__fixtures__/central-packages/cpm');

describe('central package operations (confirmations, edits, CLI, restore)', () => {
    let root: string;
    const csproj = (name: string) => path.join(root, name, `${name}.csproj`);
    const props = () => path.join(root, 'Directory.Packages.props');
    const extra = () => path.join(root, 'Packages.Extra.props');
    const read = (file: string) => fs.readFileSync(file, 'utf8');

    /** The fixture's projects as MSBuild evaluates them (see centralPackages.msbuild.test.ts), without running MSBuild */
    const states = (written: { Serilog?: string; LegacyPolly?: string } = {}): ProjectState[] => {
        const versions = [
            { Identity: 'Newtonsoft.Json', Version: '13.0.1', DefiningProjectFullPath: props() },
            { Identity: 'Serilog', Version: written.Serilog ?? '3.1.1', DefiningProjectFullPath: props() },
            { Identity: 'Polly', Version: '8.1.0', DefiningProjectFullPath: extra() },
        ];
        const global = { Identity: 'Microsoft.SourceLink.GitHub', Version: '8.0.0', DefiningProjectFullPath: props() };
        const state = (name: string, references: object[], cpm = true, globals = true): ProjectState => ({
            name, path: csproj(name), packages: parseMsbuildPackages(JSON.stringify({
                Properties: { ManagePackageVersionsCentrally: String(cpm), DirectoryPackagesPropsPath: props() },
                Items: {
                    PackageReference: [...references.map(reference => ({ DefiningProjectFullPath: csproj(name), ...reference })),
                        ...(cpm && globals ? [{ Identity: global.Identity }] : [])],
                    PackageVersion: versions,
                    GlobalPackageReference: globals ? [global] : [],
                },
            }), csproj(name)) as ProjectPackages,
        });
        return [
            state('App', [{ Identity: 'Newtonsoft.Json' }, { Identity: 'Serilog' }, { Identity: 'Polly' }]),
            state('Override', [{ Identity: 'Newtonsoft.Json', VersionOverride: '13.0.2' }]),
            state('GlobalOnly', []),
            state('OptOut', [{ Identity: 'Serilog' }], true, false),
            state('Legacy', [{ Identity: 'Polly', Version: written.LegacyPolly ?? '8.0.0' }], false),
        ];
    };

    let host: Mocked<OperationsHost>;
    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cpm-operations-')));
        fs.cpSync(fixture, root, { recursive: true });
        host = {
            ask: vi.fn(),
            states: vi.fn().mockImplementation(async () => states()),
            install: vi.fn().mockResolvedValue({ success: true, message: 'installed' }),
            uninstall: vi.fn().mockResolvedValue({ success: true, message: 'uninstalled' }),
            restore: vi.fn().mockResolvedValue({ success: true, message: 'restored' }),
            solutionPath: vi.fn().mockReturnValue(path.join(root, 'Central.slnx')),
            reevaluate: vi.fn().mockResolvedValue(undefined),
        };
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    test('a central update that reaches other projects asks first; "Update All Projects" edits the props file once', async () => {
        host.ask.mockResolvedValue('Update All Projects');
        const outcome = await changePackageVersions([{ id: 'Serilog', version: '4.0.0', projects: [csproj('App')] }], 'shared', host);
        expect(host.ask).toHaveBeenCalledWith('Change Serilog to 4.0.0 for every project that uses it?',
            'The version is set centrally in Directory.Packages.props, so it also changes for OptOut.', 'Update All Projects', 'Set for This Project Only');
        expect(outcome.cancelled).toBe(false);
        expect(read(props())).toContain('<PackageVersion Include="Serilog" Version="4.0.0" />');
        expect(host.install).not.toHaveBeenCalled();
        expect(host.restore).toHaveBeenCalledWith(path.join(root, 'Central.slnx'));
        expect((host.reevaluate.mock.calls[0][0] as string[]).map(file => path.basename(file)).sort())
            .toEqual(['App.csproj', 'GlobalOnly.csproj', 'Override.csproj', 'OptOut.csproj'].sort());
    });

    test('"Set for This Project Only" writes a VersionOverride and leaves the props file alone', async () => {
        host.ask.mockResolvedValue('Set for This Project Only');
        const before = read(props());
        await changePackageVersions([{ id: 'Serilog', version: '4.0.0', projects: [csproj('App')] }], 'shared', host);
        expect(read(props())).toBe(before);
        expect(read(csproj('App'))).toContain('<PackageReference Include="Serilog" VersionOverride="4.0.0" />');
        expect(host.restore).toHaveBeenCalledWith(csproj('App'));
    });

    test('Cancel changes nothing', async () => {
        host.ask.mockResolvedValue(undefined);
        const before = read(props());
        expect(await changePackageVersions([{ id: 'Serilog', version: '4.0.0', projects: [csproj('App')] }], 'shared', host)).toEqual({ cancelled: true, results: [] });
        expect(read(props())).toBe(before);
        expect(host.restore).not.toHaveBeenCalled();
    });

    test('no question when every project that uses the version was selected; a bulk update asks once', async () => {
        await changePackageVersions([{ id: 'Serilog', version: '4.0.0', projects: [csproj('App'), csproj('OptOut')] }], 'shared', host);
        expect(host.ask).not.toHaveBeenCalled();
        host.ask.mockResolvedValue('Update All Projects');
        await changePackageVersions([
            { id: 'Polly', version: '8.2.0', projects: [csproj('GlobalOnly')] },
            { id: 'Microsoft.SourceLink.GitHub', version: '8.0.1', projects: [csproj('App')] },
        ], 'shared', host);
        expect(host.ask).toHaveBeenCalledTimes(1);
        // a global package cannot be set for one project: only "Update All Projects"
        expect(host.ask.mock.calls[0].slice(2)).toEqual(['Update All Projects']);
    });

    // #198: Cancel while the restore waits for a feed: dotnet ends, the files edited before it are put back as they were
    describe('Cancel', () => {
        const cancelledRestore = { success: false, cancelled: true, message: 'Cancelled' };

        test('an install with the CLI cancelled in its restore: the project file is as before (dotnet add wrote the reference)', async () => {
            const before = read(csproj('Legacy'));
            host.install.mockImplementation(async projectPath => {
                fs.writeFileSync(projectPath, before.replace('</Project>', '  <ItemGroup><PackageReference Include="Polly" Version="8.2.0" /></ItemGroup>\n</Project>'));
                return { success: true, message: 'installed' };
            });
            const controller = new AbortController();
            host.restore.mockImplementation(async () => { controller.abort(); return cancelledRestore; });

            const outcome = await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host, controller.signal);

            expect(host.install).toHaveBeenCalledWith(csproj('Legacy'), 'Polly', '8.2.0', controller.signal);
            expect(host.restore).toHaveBeenCalledWith(csproj('Legacy'), controller.signal);
            expect(outcome).toMatchObject({ cancelled: true, stopped: true });
            expect(read(csproj('Legacy'))).toBe(before);
            // Evaluated again as it is now (the tree and the manager show the old version)
            expect(host.reevaluate).toHaveBeenLastCalledWith([csproj('Legacy')]);
        });

        test('a central update cancelled in its restore: Directory.Packages.props is as before', async () => {
            host.ask.mockResolvedValue('Update All Projects');
            const before = read(props());
            const controller = new AbortController();
            host.restore.mockImplementation(async () => { controller.abort(); return cancelledRestore; });

            const outcome = await changePackageVersions([{ id: 'Serilog', version: '4.0.0', projects: [csproj('App')] }], 'shared', host, controller.signal);

            expect(outcome).toMatchObject({ cancelled: true, stopped: true });
            expect(read(props())).toBe(before);
            expect((host.reevaluate.mock.lastCall![0] as string[]).map(file => path.basename(file))).toContain('App.csproj');
        });

        test('cancelled before the CLI ran: it does not run, the edits are put back', async () => {
            host.ask.mockResolvedValue('Update All Projects');
            const before = read(props());
            const controller = new AbortController();
            controller.abort();

            const outcome = await changePackageVersions([
                { id: 'Serilog', version: '4.0.0', projects: [csproj('App')] },
                { id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] },
            ], 'shared', host, controller.signal);

            expect(outcome).toMatchObject({ cancelled: true, stopped: true });
            expect(host.install).not.toHaveBeenCalled();
            expect(host.restore).not.toHaveBeenCalled();
            expect(read(props())).toBe(before);
        });

        test('an uninstall cancelled: the project file is as before', async () => {
            const before = read(csproj('Legacy'));
            const controller = new AbortController();
            host.uninstall.mockImplementation(async projectPath => {
                fs.writeFileSync(projectPath, before.replace(/<PackageReference[^>]*Polly[^>]*\/>/, ''));
                controller.abort();
                return { success: false, cancelled: true, message: 'Cancelled' };
            });

            const outcome = await uninstallPackages('Polly', [csproj('Legacy')], host, controller.signal);

            expect(host.uninstall).toHaveBeenCalledWith(csproj('Legacy'), 'Polly', controller.signal);
            expect(outcome).toMatchObject({ cancelled: true, stopped: true });
            expect(read(csproj('Legacy'))).toBe(before);
        });

        test('a consolidation cancelled in its restore: the files are as before', async () => {
            host.ask.mockResolvedValue('Consolidate');
            const before = { props: read(props()), legacy: read(csproj('Legacy')) };
            host.install.mockImplementation(async projectPath => {
                fs.writeFileSync(projectPath, before.legacy.replace('8.0.0', '8.1.0'));
                return { success: true, message: 'installed' };
            });
            const controller = new AbortController();
            host.restore.mockImplementation(async () => { controller.abort(); return cancelledRestore; });

            const outcome = await consolidatePackages([{ id: 'Polly', version: '8.1.0' }], host, controller.signal);

            expect(outcome).toMatchObject({ cancelled: true, stopped: true });
            expect(read(props())).toBe(before.props);
            expect(read(csproj('Legacy'))).toBe(before.legacy);
        });

        test('without a Cancel nothing changes: a failed restore keeps the edits (the next build restores)', async () => {
            host.restore.mockResolvedValue({ success: false, message: 'NU1301' });
            host.install.mockImplementation(async projectPath => {
                fs.writeFileSync(projectPath, read(projectPath).replace('</Project>', '<!-- added -->\n</Project>'));
                return { success: true, message: 'installed' };
            });
            const outcome = await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host, new AbortController().signal);
            expect(outcome.cancelled).toBe(false);
            expect(read(csproj('Legacy'))).toContain('<!-- added -->');
        });
    });

    test('a project without CPM is updated with the CLI, as before', async () => {
        await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host);
        expect(host.install).toHaveBeenCalledWith(csproj('Legacy'), 'Polly', '8.2.0');
        expect(read(extra())).toContain('Version="8.1.0"');
    });

    test('a project updated with the CLI is restored once, after the update (the CLI itself does not restore)', async () => {
        await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host);
        expect(host.restore.mock.calls).toEqual([[csproj('Legacy')]]);
        expect(host.install.mock.invocationCallOrder[0]).toBeLessThan(host.restore.mock.invocationCallOrder[0]);

        host.restore.mockClear();
        host.install.mockResolvedValue({ success: false, message: 'failed' });
        await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host);
        expect(host.restore).not.toHaveBeenCalled();
    });

    test('several projects changed by the CLI and by edits share one restore of the solution', async () => {
        host.ask.mockResolvedValue('Update All Projects');
        await changePackageVersions([
            { id: 'Serilog', version: '4.0.0', projects: [csproj('App')] },
            { id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] },
        ], 'shared', host);
        expect(host.restore.mock.calls).toEqual([[path.join(root, 'Central.slnx')]]);
    });

    test('projects updated with the CLI are evaluated again; a failed CLI update is not', async () => {
        await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host);
        expect(host.reevaluate).toHaveBeenCalledWith([csproj('Legacy')]);

        host.reevaluate.mockClear();
        host.install.mockResolvedValue({ success: false, message: 'failed' });
        await changePackageVersions([{ id: 'Polly', version: '8.2.0', projects: [csproj('Legacy')] }], 'shared', host);
        expect(host.reevaluate).not.toHaveBeenCalled();
    });

    test('an edit that fails leaves every file as it was and reports the error', async () => {
        fs.writeFileSync(extra(), '<Project>\n</Project>\n');
        const before = read(props());
        host.ask.mockResolvedValue('Update All Projects');
        const outcome = await changePackageVersions([
            { id: 'Serilog', version: '4.0.0', projects: [csproj('App'), csproj('OptOut')] },
            { id: 'Polly', version: '8.2.0', projects: [csproj('App')] },
        ], 'shared', host);
        expect(outcome.results).toEqual([expect.objectContaining({ success: false, message: expect.stringContaining('No <PackageVersion Include="Polly">') })]);
        expect(read(props())).toBe(before);
    });

    test('uninstall: the CLI removes the reference, then a now unused central version is removed only when the user says so', async () => {
        host.ask.mockResolvedValueOnce('Remove');
        await uninstallPackages('Polly', [csproj('App')], host);
        expect(host.uninstall).toHaveBeenCalledWith(csproj('App'), 'Polly');
        expect(host.ask).toHaveBeenCalledWith('No project uses Polly any more. Remove its version from Packages.Extra.props?', expect.any(String), 'Remove');
        expect(read(extra())).not.toContain('Polly');

        host.ask.mockReset().mockResolvedValue(undefined);
        await uninstallPackages('Serilog', [csproj('App'), csproj('OptOut')], host);
        expect(read(props())).toContain('Include="Serilog"');
    });

    test('uninstall of a global package names every project; "only this project" adds an opt-out', async () => {
        host.ask.mockResolvedValue('Remove from This Project Only');
        await uninstallPackages('Microsoft.SourceLink.GitHub', [csproj('App')], host);
        expect(host.ask).toHaveBeenCalledWith('Microsoft.SourceLink.GitHub is a global package: every project gets it from Directory.Packages.props.',
            expect.stringContaining('It applies to App, GlobalOnly, Override.'), 'Remove for All Projects', 'Remove from This Project Only');
        expect(read(csproj('App'))).toContain('<GlobalPackageReference Remove="Microsoft.SourceLink.GitHub" />');
        expect(host.uninstall).not.toHaveBeenCalled();
        expect(read(props())).toContain('GlobalPackageReference Include');
    });

    test('uninstall of a global package for all projects removes it from the props file', async () => {
        host.ask.mockResolvedValue('Remove for All Projects');
        await uninstallPackages('Microsoft.SourceLink.GitHub', [csproj('App')], host);
        expect(read(props())).not.toContain('GlobalPackageReference');
        expect(read(csproj('OptOut'))).not.toContain('GlobalPackageReference');
    });

    test('consolidate under CPM: one confirmation, the central version set, the override removed', async () => {
        host.ask.mockResolvedValue('Consolidate');
        const outcome = await consolidatePackages([{ id: 'Newtonsoft.Json', version: '13.0.3' }], host);
        expect(host.ask).toHaveBeenCalledWith('Consolidate Newtonsoft.Json to 13.0.3?', expect.stringContaining('Override: VersionOverride 13.0.2 removed'), 'Consolidate');
        expect(outcome.results).toEqual([expect.objectContaining({ success: true, packageId: 'Newtonsoft.Json' })]);
        expect(read(props())).toContain('<PackageVersion Include="Newtonsoft.Json" Version="13.0.3" />');
        expect(read(csproj('Override'))).not.toContain('VersionOverride');
        expect(host.restore).toHaveBeenCalledWith(path.join(root, 'Central.slnx'));
    });

    test('consolidate: Cancel changes nothing; projects without CPM use the CLI', async () => {
        host.ask.mockResolvedValue(undefined);
        expect((await consolidatePackages([{ id: 'Newtonsoft.Json', version: '13.0.3' }], host)).cancelled).toBe(true);
        expect(read(csproj('Override'))).toContain('VersionOverride="13.0.2"');
        await consolidatePackages([{ id: 'Polly', version: '8.1.0' }], host);
        expect(host.install).toHaveBeenCalledWith(csproj('Legacy'), 'Polly', '8.1.0');
        expect(host.reevaluate).toHaveBeenCalledWith([csproj('Legacy')]);
    });

    describe('Block updates / Allow updates: the exact version written where the version is, as Visual Studio reads it', () => {
        test('a central version used by several projects: asked first, naming them; then [3.1.1] in Directory.Packages.props, restored', async () => {
            host.ask.mockResolvedValue('Block Updates');
            const outcome = await setUpdatesBlocked('Serilog', [csproj('App'), csproj('OptOut')], true, host);
            expect(host.ask).toHaveBeenCalledWith('Block updates of Serilog for every project that uses it?',
                'The version is set centrally in Directory.Packages.props, for App, OptOut.', 'Block Updates');
            expect(outcome.cancelled).toBe(false);
            expect(read(props())).toContain('<PackageVersion Include="Serilog" Version="[3.1.1]" />');
            expect(host.install).not.toHaveBeenCalled();
            expect(host.restore).toHaveBeenCalledWith(path.join(root, 'Central.slnx'));
        });

        test('from one project\'s manager the central version reaches others too: the question names them', async () => {
            host.ask.mockResolvedValue(undefined);
            const before = read(props());
            const outcome = await setUpdatesBlocked('Serilog', [csproj('App')], true, host);
            expect(host.ask).toHaveBeenCalledWith('Block updates of Serilog for every project that uses it?',
                'The version is set centrally in Directory.Packages.props, for App, OptOut.', 'Block Updates');
            expect(outcome.cancelled).toBe(true);
            expect(read(props())).toBe(before);
        });

        test('a floating version (8.*) is not blocked: [8.*] is no version range and the restore would fail', async () => {
            host.states.mockImplementation(async () => states({ LegacyPolly: '8.*' }));
            const before = read(csproj('Legacy'));
            const outcome = await setUpdatesBlocked('Polly', [csproj('Legacy')], true, host);
            expect(read(csproj('Legacy'))).toBe(before);
            expect(host.install).not.toHaveBeenCalled();
            expect(outcome.results).toEqual([expect.objectContaining({ success: false })]);
            expect(outcome.results[0].message).toContain('8.*');
        });

        test('a VersionOverride gets the exact version in the project file, without a question', async () => {
            await setUpdatesBlocked('Newtonsoft.Json', [csproj('Override')], true, host);
            expect(host.ask).not.toHaveBeenCalled();
            expect(read(csproj('Override'))).toContain('<PackageReference Include="Newtonsoft.Json" VersionOverride="[13.0.2]" />');
        });

        test('a project without CPM: [8.0.0] written into its project file, then restored', async () => {
            await setUpdatesBlocked('Polly', [csproj('Legacy')], true, host);
            expect(read(csproj('Legacy'))).toContain('<PackageReference Include="Polly" Version="[8.0.0]" />');
            expect(host.install).not.toHaveBeenCalled();
            expect(host.restore).toHaveBeenCalled();
        });

        test('a multi-target project with a version per framework: each reference keeps its own version', async () => {
            // dotnet add package wrote the evaluated version into every reference: net10.0's 8.1.0 became [8.0.0]
            fs.writeFileSync(csproj('Legacy'), read(csproj('Legacy'))
                .replace('<TargetFramework>net8.0</TargetFramework>', '<TargetFrameworks>net8.0;net10.0</TargetFrameworks>')
                .replace(/<ItemGroup>\s*<PackageReference Include="Polly" Version="8\.0\.0" \/>\s*<\/ItemGroup>/,
                    '<ItemGroup Condition="\'$(TargetFramework)\' == \'net8.0\'">\n    <PackageReference Include="Polly" Version="8.0.0" />\n  </ItemGroup>\n'
                    + '  <ItemGroup Condition="\'$(TargetFramework)\' == \'net10.0\'">\n    <PackageReference Include="Polly">\n      <Version>8.1.0</Version>\n    </PackageReference>\n  </ItemGroup>'));
            await setUpdatesBlocked('Polly', [csproj('Legacy')], true, host);
            expect(read(csproj('Legacy'))).toContain('<PackageReference Include="Polly" Version="[8.0.0]" />');
            expect(read(csproj('Legacy'))).toContain('<Version>[8.1.0]</Version>');
            expect(host.install).not.toHaveBeenCalled();

            host.states.mockImplementation(async () => states({ LegacyPolly: '[8.0.0]' }));
            await setUpdatesBlocked('Polly', [csproj('Legacy')], false, host);
            expect(read(csproj('Legacy'))).toContain('<PackageReference Include="Polly" Version="8.0.0" />');
            expect(read(csproj('Legacy'))).toContain('<Version>8.1.0</Version>');
        });

        test('a project without CPM whose version is a property: dotnet add package, as before', async () => {
            fs.writeFileSync(csproj('Legacy'), read(csproj('Legacy')).replace('Version="8.0.0"', 'Version="$(PollyVersion)"'));
            await setUpdatesBlocked('Polly', [csproj('Legacy')], true, host);
            expect(host.install).toHaveBeenCalledWith(csproj('Legacy'), 'Polly', '[8.0.0]');
        });

        test('Allow updates writes the plain version back; a version that is not blocked is left alone', async () => {
            fs.writeFileSync(csproj('Legacy'), read(csproj('Legacy')).replace('Version="8.0.0"', 'Version="[8.0.0]"'));
            host.states.mockImplementation(async () => states({ LegacyPolly: '[8.0.0]' }));
            await setUpdatesBlocked('Polly', [csproj('Legacy')], false, host);
            expect(read(csproj('Legacy'))).toContain('<PackageReference Include="Polly" Version="8.0.0" />');
            expect(host.install).not.toHaveBeenCalled();

            host.install.mockClear();
            host.states.mockImplementation(async () => states({ LegacyPolly: '[8.0.0,9.0.0)' }));
            const outcome = await setUpdatesBlocked('Polly', [csproj('Legacy')], false, host);
            expect(host.install).not.toHaveBeenCalled();
            expect(outcome.results).toEqual([]);
        });

        test('Allow updates on a central [3.1.1]: the plain 3.1.1 in Directory.Packages.props', async () => {
            fs.writeFileSync(props(), read(props()).replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="[3.1.1]"'));
            host.states.mockImplementation(async () => states({ Serilog: '[3.1.1]' }));
            host.ask.mockResolvedValue('Allow Updates');
            await setUpdatesBlocked('Serilog', [csproj('App'), csproj('OptOut')], false, host);
            expect(host.ask).toHaveBeenCalledWith('Allow updates of Serilog for every project that uses it?',
                'The version is set centrally in Directory.Packages.props, for App, OptOut.', 'Allow Updates');
            expect(read(props())).toContain('<PackageVersion Include="Serilog" Version="3.1.1" />');
        });
    });
});
