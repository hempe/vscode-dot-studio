import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { analyzeShared, planShared } from '../../../../services/nuget/sharedPackages';
import { collectSharedInput, writeShared } from '../../../../services/nuget/sharedPackagesFiles';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';

/** Move Shared Packages to Directory.Build.props checked against real MSBuild: what each project gets afterwards (no restore, no network) */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 150000;
const fixture = path.resolve(__dirname, '../../../../__fixtures__/central-packages/shared');
const PROJECTS = ['src/App/App.csproj', 'src/Lib/Lib.csproj', 'tests/App.Tests/App.Tests.csproj', 'tests/Lib.Tests/Lib.Tests.csproj', 'tests/Other.Tests/Other.Tests.csproj'];

describe('Move Shared Packages to Directory.Build.props against real MSBuild', () => {
    let root: string;
    const file = (relative: string) => path.join(root, ...relative.split('/'));

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shared-packages-msbuild-')));
        fs.cpSync(fixture, root, { recursive: true });
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const evaluate = async (service: ProjectItemsService) => Promise.all(PROJECTS.map(async relative => ({ path: file(relative), packages: await service.evaluatePackages(file(relative)) })));
    const summary = (states: Awaited<ReturnType<typeof evaluate>>) => Object.fromEntries(states.map(state => [path.basename(state.path, '.csproj'),
        (state.packages?.references ?? []).map(reference => `${reference.id} ${reference.version}${reference.inherited ? ' (props)' : ''}`)]));

    withDotnet('every project keeps its packages (versions raised to the highest), Other.Tests gains the test packages, the props above still applies', async () => {
        const before = await evaluate(new ProjectItemsService());
        expect(summary(before)).toEqual({
            App: ['Newtonsoft.Json 13.0.3', 'StyleCop.Analyzers 1.1.118'],
            Lib: ['Newtonsoft.Json 13.0.1', 'StyleCop.Analyzers 1.1.118'],
            'App.Tests': ['coverlet.collector 6.0.4', 'Microsoft.NET.Test.Sdk 17.14.1', 'xunit 2.9.3'],
            'Lib.Tests': ['coverlet.collector 6.0.4', 'Microsoft.NET.Test.Sdk 17.14.0', 'xunit 2.9.3'],
            'Other.Tests': [],
        });
        const input = collectSharedInput(root, before);
        const analysis = analyzeShared(input);
        expect(analysis.candidates.map(candidate => candidate.id)).toEqual(['Newtonsoft.Json', 'StyleCop.Analyzers', 'coverlet.collector', 'Microsoft.NET.Test.Sdk']);
        await writeShared(planShared(input, analysis.candidates));

        const after = await evaluate(new ProjectItemsService());
        expect(summary(after)).toEqual({
            App: ['Newtonsoft.Json 13.0.3 (props)', 'StyleCop.Analyzers 1.1.118 (props)'],
            Lib: ['Newtonsoft.Json 13.0.3 (props)', 'StyleCop.Analyzers 1.1.118 (props)'],
            'App.Tests': ['coverlet.collector 6.0.4 (props)', 'Microsoft.NET.Test.Sdk 17.14.1 (props)', 'xunit 2.9.3'],
            'Lib.Tests': ['coverlet.collector 6.0.4 (props)', 'Microsoft.NET.Test.Sdk 17.14.1 (props)', 'xunit 2.9.3'],
            'Other.Tests': ['coverlet.collector 6.0.4 (props)', 'Microsoft.NET.Test.Sdk 17.14.1 (props)'],
        });
        expect(after.map(state => path.relative(root, state.packages!.buildPropsPath!))).toEqual([
            path.join('src', 'Directory.Build.props'), path.join('src', 'Directory.Build.props'),
            path.join('tests', 'Directory.Build.props'), path.join('tests', 'Directory.Build.props'), path.join('tests', 'Directory.Build.props'),
        ]);
        // The new files import the one next to the solution: its properties still reach the projects
        const company = spawnSync('dotnet', ['msbuild', file('tests/Other.Tests/Other.Tests.csproj'), '-getProperty:Company'], { encoding: 'utf8' });
        expect(company.stdout.trim()).toBe('Shared Fixture');
        // The metadata went along: the analyzers stay private
        expect(fs.readFileSync(file('src/Directory.Build.props'), 'utf8')).toContain('<PrivateAssets>all</PrivateAssets>');
    }, TIMEOUT);
});
