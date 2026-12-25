import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { projectsAffectedBy } from '../../../../services/nuget/centralPackageWatch';
import { parseMsbuildPackages } from '../../../../services/nuget/centralPackages';

/** #59: a changed Directory.Packages.props evaluates only the projects it applies to (a project left out would keep stale versions) */
describe('projectsAffectedBy', () => {
    let dir: string;
    const file = (relative: string) => path.join(dir, relative);
    const write = (relative: string, content: string) => {
        fs.mkdirSync(path.dirname(file(relative)), { recursive: true });
        fs.writeFileSync(file(relative), content);
        return file(relative);
    };
    const props = '<Project>\n  <PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup>\n</Project>\n';
    const importingAbove = '<Project>\n  <Import Project="$([MSBuild]::GetPathOfFileAbove(Directory.Packages.props, $(MSBuildThisFileDirectory)..))" />\n</Project>\n';
    /** A project as its last evaluation saw it: the Directory.Packages.props MSBuild picked, and the files its versions came from */
    const project = (relative: string, propsPath?: string, versionFiles: string[] = propsPath ? [propsPath] : []) => ({
        projectPath: file(relative),
        packages: parseMsbuildPackages(JSON.stringify({
            Properties: { ManagePackageVersionsCentrally: propsPath ? 'true' : 'false', DirectoryPackagesPropsPath: propsPath ?? '' },
            Items: { PackageVersion: versionFiles.map((defining, index) => ({ Identity: `P${index}`, Version: '1.0.0', DefiningProjectFullPath: defining })) },
        }), file(relative)),
    });
    const affected = (changed: string, projects: ReturnType<typeof project>[]) =>
        projectsAffectedBy([changed], projects).map(projectPath => path.relative(dir, projectPath));

    beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cpm-affected-'))); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    test('two solutions side by side, each with its own file (#59): only the projects of the changed one', () => {
        const one = write('One/Directory.Packages.props', props);
        const two = write('Two/Directory.Packages.props', props);
        const projects = [project('One/App/App.csproj', one), project('Two/Lib/Lib.csproj', two)];
        expect(affected(one, projects)).toEqual([path.join('One', 'App', 'App.csproj')]);
        expect(affected(two, projects)).toEqual([path.join('Two', 'Lib', 'Lib.csproj')]);
    });

    test('nested files that do not import each other: the outer one leaves the projects of the inner one alone', () => {
        const outer = write('Directory.Packages.props', props);
        const inner = write('libs/Directory.Packages.props', props);
        const projects = [project('App/App.csproj', outer), project('libs/Lib/Lib.csproj', inner)];
        expect(affected(outer, projects)).toEqual([path.join('App', 'App.csproj')]);
        expect(affected(inner, projects)).toEqual([path.join('libs', 'Lib', 'Lib.csproj')]);
    });

    test('an inner file importing the outer one (GetPathOfFileAbove): a change of the outer one applies to both', () => {
        const outer = write('Directory.Packages.props', props);
        const inner = write('libs/Directory.Packages.props', importingAbove);
        const projects = [project('App/App.csproj', outer), project('libs/Lib/Lib.csproj', inner)];
        expect(affected(outer, projects)).toEqual([path.join('App', 'App.csproj'), path.join('libs', 'Lib', 'Lib.csproj')]);
        expect(affected(inner, projects)).toEqual([path.join('libs', 'Lib', 'Lib.csproj')]);
    });

    test('a file imported with <Import> (versions as properties) applies to the projects whose props file imports it', () => {
        const versions = write('build/Versions.props', '<Project><PropertyGroup><SerilogVersion>3.1.1</SerilogVersion></PropertyGroup></Project>');
        const one = write('One/Directory.Packages.props', '<Project>\n  <Import Project="../build/Versions.props" />\n</Project>\n');
        const two = write('Two/Directory.Packages.props', props);
        expect(affected(versions, [project('One/App/App.csproj', one), project('Two/Lib/Lib.csproj', two)])).toEqual([path.join('One', 'App', 'App.csproj')]);
    });

    test('a project outside the folder: left out, unless its own file imports the changed one', () => {
        const shared = write('shared/Directory.Packages.props', props);
        const own = write('tools/Directory.Packages.props', '<Project>\n  <Import Project="../shared/Directory.Packages.props" />\n</Project>\n');
        const other = write('other/Directory.Packages.props', props);
        const projects = [project('shared/Core/Core.csproj', shared), project('tools/Tool/Tool.csproj', own), project('other/X/X.csproj', other)];
        expect(affected(shared, projects)).toEqual([path.join('shared', 'Core', 'Core.csproj'), path.join('tools', 'Tool', 'Tool.csproj')]);
    });

    test('a project whose versions come from a file outside the chain (an entry defined there): included', () => {
        const own = write('Directory.Packages.props', props);
        const elsewhere = write('eng/Packages.props', props);
        expect(affected(elsewhere, [project('App/App.csproj', own, [own, elsewhere]), project('Lib/Lib.csproj', own)])).toEqual([path.join('App', 'App.csproj')]);
    });

    test('a new file between a project and the one it uses, or above a project without one: included (MSBuild may pick it now)', () => {
        const outer = write('Directory.Packages.props', props);
        const created = write('libs/Directory.Packages.props', props);
        const projects = [project('App/App.csproj', outer), project('libs/Lib/Lib.csproj', outer), project('libs/Plain/Plain.csproj')];
        expect(affected(created, projects)).toEqual([path.join('libs', 'Lib', 'Lib.csproj'), path.join('libs', 'Plain', 'Plain.csproj')]);
    });

    test('a deleted file: the projects that used it', () => {
        const outer = write('Directory.Packages.props', props);
        const inner = write('libs/Directory.Packages.props', props);
        fs.rmSync(inner);
        expect(affected(inner, [project('App/App.csproj', outer), project('libs/Lib/Lib.csproj', inner)])).toEqual([path.join('libs', 'Lib', 'Lib.csproj')]);
    });

    test('a project that turned central package management off still uses its file (the change may turn it on)', () => {
        const own = write('Directory.Packages.props', props);
        const off = project('App/App.csproj', own);
        const turnedOff = { ...off, packages: { ...off.packages!, centrallyManaged: false } };
        expect(affected(own, [turnedOff])).toEqual([path.join('App', 'App.csproj')]);
    });

    test('a project not evaluated yet: included, nothing is known about it', () => {
        const one = write('One/Directory.Packages.props', props);
        expect(affected(one, [{ projectPath: file('Two/Lib/Lib.csproj'), packages: undefined } as never])).toEqual([path.join('Two', 'Lib', 'Lib.csproj')]);
    });
});
