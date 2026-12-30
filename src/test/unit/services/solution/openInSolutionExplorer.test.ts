// Open in Solution Explorer on a file in VS Code's Explorer: what opens for a solution or project file
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { folderToOpen, whatToOpen } from '../../../../services/solution/openInSolutionExplorer';

describe('Open in Solution Explorer: what opens', () => {
    let root: string;
    const write = (relative: string, text: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };

    beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-in-se-')); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('a .slnx or .sln opens as it is', async () => {
        const slnx = write('App.slnx', '<Solution />');
        const sln = write('Other.sln', '');
        expect(await whatToOpen(slnx)).toEqual({ kind: 'solution', solutionPath: slnx });
        expect(await whatToOpen(sln)).toEqual({ kind: 'solution', solutionPath: sln });
    });

    it('a solution filter (.slnf) opens as it is: the solution service reads it', async () => {
        const filter = write('Web.slnf', '{}');
        expect(await whatToOpen(filter)).toEqual({ kind: 'solution', solutionPath: filter });
    });

    it('a project opens with the solution that lists it (its folder or the one above)', async () => {
        const project = write('repo/App/App.csproj', '<Project />');
        const solution = write('repo/Repo.slnx', '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
        expect(await whatToOpen(project)).toEqual({ kind: 'solution', solutionPath: solution });
    });

    it('a project without a solution opens as a temporary solution with exactly that project', async () => {
        const project = write('Tool/Tool.fsproj', '<Project />');
        expect(await whatToOpen(project)).toEqual({ kind: 'temporary', key: project, name: 'Tool', projects: [project] });
    });

    it('any other file opens nothing', async () => {
        expect(await whatToOpen(write('Program.cs', ''))).toBeUndefined();
    });
});

describe('Opened without a folder: the folder the window opens on', () => {
    let root: string;
    const write = (relative: string, text: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    const filterOf = (solution: string) => JSON.stringify({ solution: { path: solution, projects: [] } });

    beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folder-to-open-'))); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('a solution or project: its own folder', async () => {
        expect(await folderToOpen(write('src/App.slnx', '<Solution />'))).toBe(path.join(root, 'src'));
        expect(await folderToOpen(write('App/App.csproj', '<Project />'))).toBe(path.join(root, 'App'));
    });

    it('a filter next to its solution: that folder', async () => {
        write('App.slnx', '<Solution />');
        expect(await folderToOpen(write('Web.slnf', filterOf('App.slnx')))).toBe(root);
    });

    it('a filter in a subfolder of its solution\'s folder: the solution\'s folder, so the solution is in the workspace', async () => {
        write('App.slnx', '<Solution />');
        expect(await folderToOpen(write('filters/Web.slnf', filterOf('..\\App.slnx')))).toBe(root);
    });

    it('a solution in a subfolder of the filter\'s folder: the filter\'s folder', async () => {
        write('src/App.sln', '');
        expect(await folderToOpen(write('Web.slnf', filterOf('src/App.sln')))).toBe(root);
    });

    it('a filter that cannot be read: its own folder', async () => {
        expect(await folderToOpen(write('broken/Web.slnf', '{'))).toBe(path.join(root, 'broken'));
    });
});
