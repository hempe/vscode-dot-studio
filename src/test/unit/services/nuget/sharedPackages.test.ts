import * as fs from 'fs';
import * as path from 'path';
import { ProjectPackages } from '../../../../services/nuget/centralPackages';
import { SharedFiles, SharedInput, SharedInputProject, analyzeShared, candidateItem, planShared, sharedPreview } from '../../../../services/nuget/sharedPackages';

/** Move Shared Packages to Directory.Build.props (#178), on texts: the fixture's files and MSBuild's answers written by hand */

const fixture = path.resolve(__dirname, '../../../../__fixtures__/central-packages/shared');
const root = path.join(path.sep, 'repo');
const at = (relative: string) => path.join(root, ...relative.split('/'));

const packages = (over: Partial<ProjectPackages> = {}): ProjectPackages => ({
    projectPath: '', centrallyManaged: false, overridesEnabled: true, multiTargeted: false, references: [], centralVersions: new Map(), globals: [], ...over,
});

/** An in-memory folder: relative path -> text; `chain` follows only the files' own names (no imports needed here) */
function files(texts: Record<string, string>, chains: Record<string, string[]> = {}): SharedFiles {
    const byPath = new Map(Object.entries(texts).map(([relative, text]) => [at(relative), text]));
    return {
        exists: file => byPath.has(file),
        read: file => {
            const text = byPath.get(file);
            if (text === undefined) {
                throw new Error(`ENOENT ${file}`);
            }
            return text;
        },
        chain: file => [file, ...(chains[path.relative(root, file).split(path.sep).join('/')] ?? []).map(at)],
    };
}

function input(projects: Record<string, string | { content: string; packages?: ProjectPackages | null }>, view: SharedFiles): SharedInput {
    return {
        solutionDir: root,
        files: view,
        projects: Object.entries(projects).map(([relative, entry]): SharedInputProject => {
            const content = typeof entry === 'string' ? entry : entry.content;
            const evaluated = typeof entry === 'string' ? packages({ projectPath: at(relative) }) : entry.packages;
            return { path: at(relative), content, packages: evaluated === null ? undefined : evaluated ?? packages({ projectPath: at(relative) }) };
        }),
    };
}

const fromFixture = (relative: string) => fs.readFileSync(path.join(fixture, ...relative.split('/')), 'utf8');
const FIXTURE_PROJECTS = ['src/App/App.csproj', 'src/Lib/Lib.csproj', 'tests/App.Tests/App.Tests.csproj', 'tests/Lib.Tests/Lib.Tests.csproj', 'tests/Other.Tests/Other.Tests.csproj'];

/** The fixture as MSBuild sees it: every project imports the Directory.Build.props next to the solution */
function fixtureInput(): SharedInput {
    const texts: Record<string, string> = { 'Directory.Build.props': fromFixture('Directory.Build.props') };
    for (const relative of FIXTURE_PROJECTS) {
        texts[relative] = fromFixture(relative);
    }
    return input(Object.fromEntries(FIXTURE_PROJECTS.map(relative => [relative, {
        content: texts[relative], packages: packages({ projectPath: at(relative), buildPropsPath: at('Directory.Build.props') }),
    }])), files(texts));
}

describe('move shared packages: what is offered', () => {
    test('per folder the projects share: src/ gets the analyzers and Newtonsoft.Json, tests/ the test packages; a conditional one is not offered', () => {
        const analysis = analyzeShared(fixtureInput());
        expect(analysis.refusal).toBeUndefined();
        expect(analysis.candidates.map(candidate => `${path.relative(root, candidate.target)} ${candidate.id} ${candidate.version}`)).toEqual([
            `${path.join('src', 'Directory.Build.props')} Newtonsoft.Json 13.0.3`,
            `${path.join('src', 'Directory.Build.props')} StyleCop.Analyzers 1.1.118`,
            `${path.join('tests', 'Directory.Build.props')} coverlet.collector 6.0.4`,
            `${path.join('tests', 'Directory.Build.props')} Microsoft.NET.Test.Sdk 17.14.1`,
        ]);
        const coverlet = analysis.candidates.find(candidate => candidate.id === 'coverlet.collector')!;
        expect(coverlet.targetExists).toBe(false);
        expect(coverlet.gainers).toEqual([at('tests/Other.Tests/Other.Tests.csproj')]);
        // xunit: Lib.Tests has it under a Condition, so it is not moved (it would be in Lib.Tests twice)
        expect(analysis.candidates.some(candidate => candidate.id === 'xunit')).toBe(false);
    });

    test('the quick pick: packages every project there has are picked, those that would reach others are not', () => {
        const analysis = analyzeShared(fixtureInput());
        const items = analysis.candidates.map(candidate => candidateItem(candidate, root));
        expect(items[0]).toEqual({
            label: 'Newtonsoft.Json', description: `13.0.3 → ${path.join('src', 'Directory.Build.props')}`,
            detail: 'In all 2 projects there; versions 13.0.3, 13.0.1: 13.0.3 for all', picked: true,
        });
        expect(items[2]).toEqual({
            label: 'coverlet.collector', description: `6.0.4 → ${path.join('tests', 'Directory.Build.props')}`,
            detail: 'In 2 of 3 projects there; also added to Other.Tests', picked: false,
        });
    });

    test('different metadata: not offered', () => {
        const view = files({});
        const analysis = analyzeShared(input({
            'a/A.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" PrivateAssets="all" /></ItemGroup></Project>',
            'b/B.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
        }, view));
        expect(analysis.candidates).toEqual([]);
        expect(analysis.refusal).toMatch(/No package is referenced the same way/);
    });

    test('versions that cannot be compared and differ, a floating one, a VersionOverride, an Update: not offered', () => {
        const pair = (a: string, b: string) => analyzeShared(input({
            'a/A.csproj': `<Project><ItemGroup>${a}</ItemGroup></Project>`,
            'b/B.csproj': `<Project><ItemGroup>${b}</ItemGroup></Project>`,
        }, files({}))).candidates;
        expect(pair('<PackageReference Include="X" Version="$(XVersion)" />', '<PackageReference Include="X" Version="1.0.0" />')).toEqual([]);
        expect(pair('<PackageReference Include="X" Version="1.*" />', '<PackageReference Include="X" Version="1.0.0" />')).toEqual([]);
        expect(pair('<PackageReference Include="X" VersionOverride="1.0.0" />', '<PackageReference Include="X" VersionOverride="1.0.0" />')).toEqual([]);
        expect(pair('<PackageReference Update="X" Version="1.0.0" />', '<PackageReference Update="X" Version="1.0.0" />')).toEqual([]);
        // The same property in both: kept as written (MSBuild reads it per project, as before)
        expect(pair('<PackageReference Include="X" Version="$(XVersion)" />', '<PackageReference Include="X" Version="$(XVersion)" />').map(candidate => candidate.version)).toEqual(['$(XVersion)']);
    });

    test('a package one of the projects gets from a props file already: not offered', () => {
        const analysis = analyzeShared(input({
            'a/A.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
            'b/B.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
            'c/C.csproj': { content: '<Project />', packages: packages({ references: [{ id: 'X', version: '1.0.0', source: 'project', inherited: true }] }) },
        }, files({})));
        expect(analysis.candidates).toEqual([]);
    });

    test('a project that could not be evaluated: refused, named', () => {
        const analysis = analyzeShared(input({
            'a/A.csproj': '<Project />',
            'b/B.csproj': { content: '<Project />', packages: null },
        }, files({})));
        expect(analysis.refusal).toMatch(/^B\.csproj could not be evaluated/);
    });

    test('a project with its own Directory.Build.props below the folder (not importing the new one) keeps its reference', () => {
        const analysis = analyzeShared(input({
            'a/A.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
            'b/B.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
            'c/C.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>', packages: packages({ buildPropsPath: at('c/Directory.Build.props') }) },
        }, files({ 'c/Directory.Build.props': '<Project />' })));
        expect(analysis.candidates).toHaveLength(1);
        expect(analysis.candidates[0].havers.map(haver => haver.path)).toEqual([at('a/A.csproj'), at('b/B.csproj')]);
        expect(analysis.candidates[0].gainers).toEqual([]);
    });

    test('an existing Directory.Build.props: only the projects that import it count', () => {
        const props = '<Project>\n  <PropertyGroup>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n';
        const analysis = analyzeShared(input({
            'a/A.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>', packages: packages({ buildPropsPath: at('a/Directory.Build.props') }) },
            'b/B.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>', packages: packages({ buildPropsPath: at('Directory.Build.props') }) },
            'c/C.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>', packages: packages({ buildPropsPath: at('Directory.Build.props') }) },
        }, files({ 'Directory.Build.props': props, 'a/Directory.Build.props': '<Project />' }, { 'a/Directory.Build.props': ['Directory.Build.props'] })));
        // a's own props file imports the one next to the solution: all three
        expect(analysis.candidates[0].targetExists).toBe(true);
        expect(analysis.candidates[0].havers).toHaveLength(3);
    });
});

describe('move shared packages: projects that are not C#, Visual Basic or F#', () => {
    test('a .esproj or .sqlproj below the folder would get the package unseen: not offered there; elsewhere offered', () => {
        const shared = fixtureInput();
        const ids = (others: string[]) => analyzeShared({ ...shared, otherProjects: others.map(at) }).candidates.map(candidate => candidate.id);
        // tests/Frontend is below tests/: the test packages are not offered, src/'s are
        expect(ids(['tests/Frontend/Frontend.esproj'])).toEqual(['Newtonsoft.Json', 'StyleCop.Analyzers']);
        // a database project next to the solution is below neither src/ nor tests/: all four
        expect(ids(['Database/Database.sqlproj'])).toEqual(['Newtonsoft.Json', 'StyleCop.Analyzers', 'coverlet.collector', 'Microsoft.NET.Test.Sdk']);
        // below both: nothing left, refused
        const analysis = analyzeShared({ ...shared, otherProjects: [at('src/Db/Db.sqlproj'), at('tests/Web/Web.esproj')] });
        expect(analysis.candidates).toEqual([]);
        expect(analysis.refusal).toMatch(/No package is referenced the same way/);
    });

    test('a target next to the solution: any other project of the solution below it blocks it', () => {
        const shared = input({
            'a/A.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
            'b/B.csproj': '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>',
        }, files({}));
        const ids = (others: string[]) => analyzeShared({ ...shared, otherProjects: others.map(at) }).candidates.map(candidate => candidate.id);
        expect(ids([])).toEqual(['X']);
        expect(ids(['c/Client.esproj'])).toEqual([]);
    });
});

describe('move shared packages: Central Package Management', () => {
    const central = (ids: string[]) => new Map(ids.map(id => [id.toLowerCase(), { id, version: '1.0.0', file: at('Directory.Packages.props') }]));
    const cpm = (ids: string[]) => packages({ centrallyManaged: true, centralVersions: central(ids) });

    test('references without a version move without one', () => {
        const view = files({});
        const shared = input({
            'a/A.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" PrivateAssets="all" /></ItemGroup></Project>', packages: cpm(['X']) },
            'b/B.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" PrivateAssets="all" /></ItemGroup></Project>', packages: cpm(['X']) },
            'c/C.csproj': { content: '<Project />', packages: cpm(['X']) },
        }, view);
        const analysis = analyzeShared(shared);
        expect(analysis.candidates.map(candidate => [candidate.id, candidate.version, candidate.gainers.length])).toEqual([['X', undefined, 1]]);
        const plan = planShared(shared, analysis.candidates);
        expect(plan.targets[0].content).toContain('<PackageReference Include="X" PrivateAssets="all" />');
    });

    test('a project the file reaches without a central version for it, or one not on CPM: not offered', () => {
        expect(analyzeShared(input({
            'a/A.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" /></ItemGroup></Project>', packages: cpm(['X']) },
            'b/B.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" /></ItemGroup></Project>', packages: cpm(['X']) },
            'c/C.csproj': { content: '<Project />', packages: cpm([]) },
        }, files({}))).candidates).toEqual([]);
        expect(analyzeShared(input({
            'a/A.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" /></ItemGroup></Project>', packages: cpm(['X']) },
            'b/B.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" /></ItemGroup></Project>', packages: cpm(['X']) },
            'c/C.csproj': '<Project />',
        }, files({}))).candidates).toEqual([]);
    });
});

describe('move shared packages: the files written', () => {
    test('new tests/Directory.Build.props imports the one above it; the references leave the projects, an empty ItemGroup with them', () => {
        const shared = fixtureInput();
        const analysis = analyzeShared(shared);
        const plan = planShared(shared, analysis.candidates.filter(candidate => candidate.target.includes('tests')));
        expect(plan.targets).toHaveLength(1);
        expect(plan.targets[0]).toEqual({
            path: at('tests/Directory.Build.props'), created: true, ids: ['coverlet.collector', 'Microsoft.NET.Test.Sdk'], content: [
                '<Project>',
                '  <Import Project="$([MSBuild]::GetPathOfFileAbove(\'Directory.Build.props\', \'$(MSBuildThisFileDirectory)../\'))" />',
                '',
                '  <ItemGroup>',
                '    <PackageReference Include="coverlet.collector" Version="6.0.4" />',
                '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />',
                '  </ItemGroup>',
                '</Project>',
                '',
            ].join('\n'),
        });
        const libTests = plan.edits.find(edit => edit.path === at('tests/Lib.Tests/Lib.Tests.csproj'))!.content;
        expect(libTests).toContain('  <ItemGroup>\n    <PackageReference Include="xunit" Version="2.9.3" Condition="\'$(Configuration)\' == \'Debug\'" />\n  </ItemGroup>');
        expect(libTests).not.toMatch(/coverlet|Test\.Sdk/);
        expect(plan.edits.map(edit => path.relative(root, edit.path))).toEqual([path.join('tests', 'App.Tests', 'App.Tests.csproj'), path.join('tests', 'Lib.Tests', 'Lib.Tests.csproj')]);
    });

    test('child metadata is kept as child elements; a Version element counts as the version', () => {
        const shared = fixtureInput();
        const plan = planShared(shared, analyzeShared(shared).candidates.filter(candidate => candidate.target.includes('src')));
        expect(plan.targets[0].content).toContain([
            '    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />',
            '    <PackageReference Include="StyleCop.Analyzers" Version="1.1.118">',
            '      <PrivateAssets>all</PrivateAssets>',
            '      <IncludeAssets>runtime; build; native; contentfiles; analyzers</IncludeAssets>',
            '    </PackageReference>',
        ].join('\n'));
        // The PackageReferences were the only items of the ItemGroup: it goes with them
        expect(plan.edits.find(edit => edit.path === at('src/Lib/Lib.csproj'))!.content).toBe([
            '<Project Sdk="Microsoft.NET.Sdk">', '', '  <PropertyGroup>', '    <TargetFramework>net10.0</TargetFramework>', '  </PropertyGroup>', '', '</Project>', '',
        ].join('\n'));
    });

    test('two new files, one above the other: the lower one imports the upper one', () => {
        const shared = input({
            'a/x/A.csproj': '<Project><ItemGroup><PackageReference Include="Inner" Version="1.0.0" /><PackageReference Include="Outer" Version="1.0.0" /></ItemGroup></Project>',
            'a/y/B.csproj': '<Project><ItemGroup><PackageReference Include="Inner" Version="1.0.0" /><PackageReference Include="Outer" Version="1.0.0" /></ItemGroup></Project>',
            'b/C.csproj': '<Project><ItemGroup><PackageReference Include="Outer" Version="1.0.0" /></ItemGroup></Project>',
        }, files({}));
        const analysis = analyzeShared(shared);
        expect(analysis.candidates.map(candidate => [path.relative(root, candidate.target), candidate.id])).toEqual([
            ['Directory.Build.props', 'Outer'], [path.join('a', 'Directory.Build.props'), 'Inner'],
        ]);
        const plan = planShared(shared, analysis.candidates);
        expect(plan.targets.find(target => target.path === at('a/Directory.Build.props'))!.content).toContain('GetPathOfFileAbove');
        expect(plan.targets.find(target => target.path === at('Directory.Build.props'))!.content).not.toContain('Import');
    });

    test('an existing Directory.Build.props gets a new ItemGroup at its end, the rest stays', () => {
        const props = '<Project>\r\n\t<PropertyGroup>\r\n\t\t<Nullable>enable</Nullable>\r\n\t</PropertyGroup>\r\n</Project>\r\n';
        const shared = input({
            'a/A.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>', packages: packages({ buildPropsPath: at('Directory.Build.props') }) },
            'b/B.csproj': { content: '<Project><ItemGroup><PackageReference Include="X" Version="1.0.0" /></ItemGroup></Project>', packages: packages({ buildPropsPath: at('Directory.Build.props') }) },
        }, files({ 'Directory.Build.props': props }));
        const plan = planShared(shared, analyzeShared(shared).candidates);
        expect(plan.targets[0]).toMatchObject({ created: false });
        expect(plan.targets[0].content).toBe('<Project>\r\n\t<PropertyGroup>\r\n\t\t<Nullable>enable</Nullable>\r\n\t</PropertyGroup>\r\n\r\n\t<ItemGroup>\r\n\t\t<PackageReference Include="X" Version="1.0.0" />\r\n\t</ItemGroup>\r\n</Project>\r\n');
    });

    test('the preview names the files, the projects, those that gain a package and the raised versions', () => {
        const shared = fixtureInput();
        const plan = planShared(shared, analyzeShared(shared).candidates);
        const preview = sharedPreview(plan, root);
        expect(preview.message).toBe('Move 4 packages to Directory.Build.props?');
        expect(preview.detail).toContain(`New file ${path.join('tests', 'Directory.Build.props')}:\n  coverlet.collector 6.0.4\n  Microsoft.NET.Test.Sdk 17.14.1`);
        expect(preview.detail).toContain(`Projects that get a package they did not reference:\n  ${path.join('tests', 'Other.Tests', 'Other.Tests.csproj')}: coverlet.collector, Microsoft.NET.Test.Sdk`);
        expect(preview.detail).toContain(`Raised to the shared version:\n  ${path.join('src', 'Lib', 'Lib.csproj')}: Newtonsoft.Json 13.0.1 → 13.0.3\n  ${path.join('tests', 'Lib.Tests', 'Lib.Tests.csproj')}: Microsoft.NET.Test.Sdk 17.14.0 → 17.14.1`);
        expect(preview.detail).toMatch(/Then the solution is restored/);
    });
});
