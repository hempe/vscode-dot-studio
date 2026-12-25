// The solution file edits behind the handler (architecture finding 24, 1.9 "solution file edits behind the handler"): the .sln and
// the .slnx editor make the same change for each operation. Both fixtures of solution-hierarchy describe the same solution; each
// edit is made on both, and the solutions parsed from the results must again be the same (and what the edit asked for).
import * as fs from 'fs';
import * as path from 'path';
import { createSolutionFileHandler, ISolutionFileHandler } from '../../../handlers';
import { SolutionFileParser } from '../../../parsers/solutionFileParser';
import { SolutionFile, SolutionProject } from '../../../types/solution';

const fixtures = path.join(__dirname, '../../../__fixtures__/solution-hierarchy');

interface Loaded {
    handler: ISolutionFileHandler;
    content: string;
    file: SolutionFile;
}

async function load(name: string): Promise<Loaded> {
    const handler = createSolutionFileHandler(path.join(fixtures, name));
    const content = fs.readFileSync(path.join(fixtures, name), 'utf8');
    return { handler, content, file: await handler.parse(content) };
}

const norm = (p: string) => p.replace(/\\/g, '/');

/**
 * The solution as a sorted list of lines, independent of the format: each folder by its path with its solution items, each project
 * by its path with the folder it is in
 */
function shape(file: SolutionFile): string[] {
    const parentOf = (guid: string) => file.nestedProjects.find(n => n.childGuid.toUpperCase() === guid.toUpperCase())?.parentGuid;
    const pathOf = (project: SolutionProject): string => {
        const parent = parentOf(project.guid);
        const folder = parent && file.projects.find(p => p.guid.toUpperCase() === parent.toUpperCase());
        return `${folder ? pathOf(folder) : ''}/${SolutionFileParser.isSolutionFolder(project) ? project.name : norm(project.path)}`;
    };
    return file.projects.map(project => SolutionFileParser.isSolutionFolder(project)
        ? `folder ${pathOf(project)}${SolutionFileParser.getSolutionItems(project).map(item => ` [${norm(item)}]`).sort().join('')}`
        : `project ${pathOf(project)}`).sort();
}

/** The GUID of the folder at that path (`Libraries/Shared`) in this format's model */
function folder(file: SolutionFile, folderPath: string): string {
    const wanted = `folder /${folderPath}`;
    const parentOf = (guid: string) => file.nestedProjects.find(n => n.childGuid.toUpperCase() === guid.toUpperCase())?.parentGuid;
    const pathOf = (guid: string): string => {
        const own = file.projects.find(p => p.guid.toUpperCase() === guid.toUpperCase())!;
        const parent = parentOf(guid);
        return `${parent ? pathOf(parent) : ''}/${own.name}`;
    };
    const found = file.projects.find(p => SolutionFileParser.isSolutionFolder(p) && `folder ${pathOf(p.guid)}` === wanted);
    if (!found) {
        throw new Error(`no folder ${folderPath}`);
    }
    return found.guid;
}

function project(file: SolutionFile, projectPath: string): SolutionProject {
    const found = file.projects.find(p => !SolutionFileParser.isSolutionFolder(p) && norm(p.path) === projectPath);
    if (!found) {
        throw new Error(`no project ${projectPath}`);
    }
    return found;
}

type Edit = (loaded: Loaded) => string;

/** Makes the edit on both formats; the two results, parsed, have one shape: returned */
async function both(edit: Edit): Promise<string[]> {
    const shapes: string[][] = [];
    for (const name of ['TestHierarchy.sln', 'TestHierarchy.slnx']) {
        const loaded = await load(name);
        const edited = edit(loaded);
        shapes.push(shape(await loaded.handler.parse(edited)));
    }
    expect(shapes[1]).toEqual(shapes[0]);
    return shapes[0];
}

/** What the fixtures are before any edit */
let before: string[];

beforeAll(async () => {
    before = await both(({ content }) => content);
});

/** The shape after taking `removed` lines out and putting `added` ones in */
const changed = (removed: string[], added: string[]) => [...before.filter(line => !removed.includes(line)), ...added].sort();

describe('the .sln and .slnx editors make the same edits', () => {
    it('the fixtures describe the same solution', () => {
        expect(before).toContain('folder /Web Projects [README.md]');
        expect(before).toContain('project /Libraries/Shared/lib/Utils/Utils.csproj');
        expect(before).toContain('project /standalone/StandaloneProject.csproj');
    });

    it('add a folder at the root and in a folder', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.addFolder(content, file, 'New'))).toEqual(changed([], ['folder /New']));
        expect(await both(({ handler, content, file }) => handler.editor.addFolder(content, file, 'Inner', folder(file, 'Libraries/Shared'))))
            .toEqual(changed([], ['folder /Libraries/Shared/Inner']));
    });

    it('remove a folder with its subfolders and projects', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.removeFolder(content, file, folder(file, 'Libraries')))).toEqual(changed([
            'folder /Libraries', 'folder /Libraries/Shared',
            'project /Libraries/lib/CoreLibrary/CoreLibrary.csproj', 'project /Libraries/Shared/lib/Utils/Utils.csproj',
        ], []));
    });

    it('rename a folder', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.renameFolder(content, file, folder(file, 'Tools'), 'Utilities')))
            .toEqual(changed(['folder /Tools'], ['folder /Utilities']));
    });

    it('move a folder into another one and back to the root', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.moveFolder(content, file, folder(file, 'Tools'), folder(file, 'Libraries'))))
            .toEqual(changed(['folder /Tools'], ['folder /Libraries/Tools']));
        expect(await both(({ handler, content, file }) => handler.editor.moveFolder(content, file, folder(file, 'Libraries/Shared'), undefined)))
            .toEqual(changed(['folder /Libraries/Shared', 'project /Libraries/Shared/lib/Utils/Utils.csproj'],
                ['folder /Shared', 'project /Shared/lib/Utils/Utils.csproj']));
    });

    it('add, remove and move a solution item', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.addItem(content, file, folder(file, 'Tools'), 'docs/notes.md')))
            .toEqual(changed(['folder /Tools'], ['folder /Tools [docs/notes.md]']));
        expect(await both(({ handler, content }) => handler.editor.removeItem(content, 'README.md')))
            .toEqual(changed(['folder /Web Projects [README.md]'], ['folder /Web Projects']));
        expect(await both(({ handler, content, file }) => handler.editor.moveItem(content, file, folder(file, 'Web Projects'), folder(file, 'Tools'), 'README.md')))
            .toEqual(changed(['folder /Web Projects [README.md]', 'folder /Tools'], ['folder /Web Projects', 'folder /Tools [README.md]']));
    });

    it('add a project at the root and in a folder', async () => {
        const entry = { projectPath: path.join(fixtures, 'db/Db.sqlproj'), relativePath: 'db/Db.sqlproj', guid: '{0A0A0A0A-0000-4000-8000-000000000001}' };
        expect(await both(({ handler, content, file }) => handler.editor.addProject(content, file, entry)))
            .toEqual(changed([], ['project /db/Db.sqlproj']));
        expect(await both(({ handler, content, file }) => handler.editor.addProject(content, file, { ...entry, folderPath: 'Libraries/Shared' })))
            .toEqual(changed([], ['project /Libraries/Shared/db/Db.sqlproj']));
    });

    it('a project into a folder that is not there is refused by both', async () => {
        for (const name of ['TestHierarchy.sln', 'TestHierarchy.slnx']) {
            const { handler, content, file } = await load(name);
            const entry = { projectPath: path.join(fixtures, 'db/Db.sqlproj'), relativePath: 'db/Db.sqlproj', guid: '{0A0A0A0A-0000-4000-8000-000000000001}' };
            if (handler.fileType === '.sln') {
                expect(() => handler.editor.addProject(content, file, { ...entry, folderPath: 'Missing' })).toThrow(/Missing/);
            } else {
                // A .slnx folder is a path: the folder is made (as before the handler held the edits)
                expect(shape(await handler.parse(handler.editor.addProject(content, file, { ...entry, folderPath: 'Missing' }))))
                    .toEqual(changed([], ['folder /Missing', 'project /Missing/db/Db.sqlproj']));
            }
        }
    });

    it('remove a project; its folder stays', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.removeProject(content, project(file, 'lib/Utils/Utils.csproj'))))
            .toEqual(changed(['project /Libraries/Shared/lib/Utils/Utils.csproj'], []));
    });

    it('move a project into a folder and to the root', async () => {
        expect(await both(({ handler, content, file }) => handler.editor.moveProject(content, file, project(file, 'standalone/StandaloneProject.csproj'), folder(file, 'Tools'))))
            .toEqual(changed(['project /standalone/StandaloneProject.csproj', 'folder /Tools'], ['project /Tools/standalone/StandaloneProject.csproj', 'folder /Tools']));
        expect(await both(({ handler, content, file }) => handler.editor.moveProject(content, file, project(file, 'src/WebApp/WebApp.csproj'), undefined)))
            .toEqual(changed(['project /Web Projects/src/WebApp/WebApp.csproj'], ['project /src/WebApp/WebApp.csproj']));
    });

    it('rename a project', async () => {
        expect(await both(({ handler, content }) => handler.editor.renameProject(content, 'src/WebApp/WebApp.csproj', 'src/WebApp/WebSite.csproj', 'WebSite')))
            .toEqual(changed(['project /Web Projects/src/WebApp/WebApp.csproj'], ['project /Web Projects/src/WebApp/WebSite.csproj']));
    });

    it('a .sln edit keeps its line endings', async () => {
        const { handler, content, file } = await load('TestHierarchy.sln');
        const crlf = content.replace(/\r?\n/g, '\r\n');
        const edited = handler.editor.addFolder(crlf, file, 'New');
        expect(edited.split('\r\n').length).toBe(edited.split('\n').length);
        expect(edited).toContain('"New", "New"');
    });

    it('the header: a .sln without it looks half written, a .slnx has none', async () => {
        const sln = await load('TestHierarchy.sln');
        const slnx = await load('TestHierarchy.slnx');
        expect(sln.handler.missingHeader(sln.content)).toBe(false);
        expect(sln.handler.missingHeader('')).toBe(true);
        expect(slnx.handler.missingHeader('')).toBe(false);
    });
});
