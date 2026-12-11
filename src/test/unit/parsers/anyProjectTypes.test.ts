// Any MSBuild project (`*proj`) in the solution is a project (vscode-solution-explorer's #327): a SQL database project, a JavaScript
// project, a shared project, a Docker Compose project... not only C#, Visual Basic and F#
import * as fs from 'fs';
import * as path from 'path';
import { minimatch } from 'minimatch';
import { isMsbuildProjectFile, projectFileKind, PROJECT_FILE_EXTENSIONS, PROJECT_FILE_GLOB } from '../../../parsers/projectKind';
import { SolutionFileParser } from '../../../parsers/solutionFileParser';
import { createSolutionFileHandler } from '../../../handlers';

const fixture = path.join(__dirname, '..', '..', '..', '__fixtures__', 'any-project-types');

describe('the kind of a project file', () => {
    it('C#, Visual Basic and F# projects are .NET projects', () => {
        expect(['App.csproj', 'App.vbproj', 'App.FSPROJ'].map(projectFileKind)).toEqual(['dotnet', 'dotnet', 'dotnet']);
    });

    it('an .esproj is a JavaScript project, an .sqlproj a SQL database project', () => {
        expect(projectFileKind('web.client.esproj')).toBe('javascript');
        expect(projectFileKind('Db.sqlproj')).toBe('sql');
    });

    it('any other *proj is a plain MSBuild project', () => {
        expect(['docker-compose.dcproj', 'Shared.shproj', 'Setup.wixproj', 'Native.vcxproj', 'App.pyproj', 'build.proj'].map(projectFileKind))
            .toEqual(['msbuild', 'msbuild', 'msbuild', 'msbuild', 'msbuild', 'msbuild']);
    });

    it('files that are not MSBuild projects are none: a shared project\'s items, setup and old C++ projects, other files', () => {
        expect(['Shared.projitems', 'Setup.vdproj', 'Old.vcproj', 'readme.md', 'project.json'].map(projectFileKind))
            .toEqual([undefined, undefined, undefined, undefined, undefined]);
        expect(isMsbuildProjectFile('/repo/Db/Db.sqlproj')).toBe(true);
        expect(isMsbuildProjectFile('/repo/Shared/Shared.projitems')).toBe(false);
    });

    it('the file watcher sees every project file', () => {
        for (const file of ['src/App/App.csproj', 'Db/Db.sqlproj', 'web.client/web.client.esproj', 'Compose/docker-compose.dcproj', 'Shared/Shared.shproj']) {
            expect(minimatch(file, PROJECT_FILE_GLOB)).toBe(true);
        }
        expect(minimatch('Shared/Shared.projitems', PROJECT_FILE_GLOB)).toBe(false);
    });

    it('Add Existing Project offers the usual project files, not only C#, Visual Basic and F#', () => {
        expect(PROJECT_FILE_EXTENSIONS).toEqual(expect.arrayContaining(['csproj', 'vbproj', 'fsproj', 'esproj', 'sqlproj', 'shproj', 'dcproj', 'vcxproj', 'wixproj', 'proj']));
    });
});

describe('a solution with other project types', () => {
    const names = (projects: { name: string }[]) => projects.map(project => project.name).sort();

    it('keeps them in a .sln, all four are projects', async () => {
        const solution = await SolutionFileParser.parse(fs.readFileSync(path.join(fixture, 'AnyProjectTypes.sln'), 'utf8'), fixture);
        expect(names(solution.projects)).toEqual(['Db', 'Shared', 'docker-compose', 'web.client']);
        expect(solution.projects.filter(project => SolutionFileParser.isProject(project))).toHaveLength(4);
    });

    it('keeps them in a .slnx, named without their extension and typed by it', async () => {
        const handler = createSolutionFileHandler(path.join(fixture, 'AnyProjectTypes.slnx'));
        const solution = await handler.parse(await handler.read());
        expect(names(solution.projects)).toEqual(['Db', 'Shared', 'docker-compose', 'web.client']);
        expect(solution.projects.filter(project => SolutionFileParser.isProject(project))).toHaveLength(4);
        const type = (name: string) => solution.projects.find(project => project.name === name)?.typeGuid;
        expect(type('Db')).toBe('{42EA0DBD-9CF1-443E-919E-BE9C484E4577}');
        expect(type('web.client')).toBe('{54A90642-561A-4BB1-A94E-469ADEE60C69}');
        expect(type('Shared')).toBe('{D954291E-2A0B-460D-934E-DC6B0785DB48}');
    });

    it('solution folders are not projects', async () => {
        const solution = await SolutionFileParser.parse(
            'Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "src", "src", "{AAAAAAAA-0000-0000-0000-000000000001}"\nEndProject\n', fixture);
        expect(SolutionFileParser.isProject(solution.projects[0])).toBe(false);
    });
});
