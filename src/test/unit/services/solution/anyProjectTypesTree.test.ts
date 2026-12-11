// Any MSBuild project in the solution shows with its files and can be built (vscode-solution-explorer's #327): the tree of
// src/__fixtures__/any-project-types (a .sqlproj, an .esproj, a .shproj and a .dcproj), from a .sln and a .slnx
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => watcher,
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showErrorMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
}, { virtual: true });

// The parsers refuse paths under /tmp (and /var, where macOS keeps its temp dir)
jest.mock('../../../../core/constants', () => ({
    ...jest.requireActual('../../../../core/constants'),
    isSystemPath: () => false,
}));

import { Solution } from '../../../../core/Solution';
import { SolutionTreeService } from '../../../../services/solution/solutionTreeService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { ProjectNode } from '../../../../types';
import { MSBUILD_PROJECT } from '../../../../core/contextMenus';

const fixture = path.join(__dirname, '..', '..', '..', '..', '__fixtures__', 'any-project-types');

describe.each(['AnyProjectTypes.sln', 'AnyProjectTypes.slnx'])('other project types in %s', solutionFile => {
    let dir: string;
    let solution: Solution;

    beforeEach(async () => {
        // No MSBuild in unit tests: every evaluation fails, as it does for the shared project on Linux (Visual Studio's targets)
        jest.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'any-project-types-')));
        fs.cpSync(fixture, dir, { recursive: true });
        // Build output and npm's packages never show
        for (const folder of ['web.client/node_modules/vite', 'web.client/obj/Debug', 'Db/bin/Debug']) {
            fs.mkdirSync(path.join(dir, folder), { recursive: true });
            fs.writeFileSync(path.join(dir, folder, 'x.txt'), '');
        }
        solution = new Solution(path.join(dir, solutionFile));
        await solution.ready;
        for (const project of solution.projects.values()) {
            while (!project.isInitialized) {
                await new Promise(resolve => setTimeout(resolve, 5));
            }
        }
    });
    afterEach(() => { solution.dispose(); fs.rmSync(dir, { recursive: true, force: true }); jest.restoreAllMocks(); });

    const projectNodes = async () => ((await SolutionTreeService.buildSolutionTree(solution))[0].children ?? []) as ProjectNode[];
    const rootNames = async (projectFile: string) => {
        const project = solution.getProject(path.join(dir, projectFile));
        expect(project).toBeDefined();
        return (await project!.getRootChildren()).map(child => child.name);
    };

    it('loads all four as projects, each with its kind and the plain MSBuild project menu', async () => {
        expect(solution.projects.size).toBe(4);
        const nodes = Object.fromEntries((await projectNodes()).map(node => [node.name, { kind: node.projectKind, menu: node.contextValue }]));
        expect(nodes).toEqual({
            'Db': { kind: 'sql', menu: MSBUILD_PROJECT },
            'web.client': { kind: 'javascript', menu: MSBUILD_PROJECT },
            'Shared': { kind: 'msbuild', menu: MSBUILD_PROJECT },
            'docker-compose': { kind: 'msbuild', menu: MSBUILD_PROJECT },
        });
    });

    it('shows their files without Dependencies and without the project file', async () => {
        expect(await rootNames('Db/Db.sqlproj')).toEqual(['Tables']);
        expect(await rootNames('web.client/web.client.esproj')).toEqual(['src', 'package.json']);
    });

    it('a shared project shows its files, not its .projitems', async () => {
        expect(await rootNames('Shared/Shared.shproj')).toEqual(['Helper.cs']);
    });

    it('Rename renames a .sqlproj: the file, the solution entry and the tree', async () => {
        const newPath = await solution.renameProject(path.join(dir, 'Db/Db.sqlproj'), 'DbRenamed');
        expect(newPath).toBe(path.join(dir, 'Db/DbRenamed.sqlproj'));
        expect(fs.existsSync(newPath)).toBe(true);
        expect(fs.existsSync(path.join(dir, 'Db/Db.sqlproj'))).toBe(false);
        const text = fs.readFileSync(path.join(dir, solutionFile), 'utf8');
        expect(text).toContain(solutionFile.endsWith('.slnx') ? 'Db/DbRenamed.sqlproj' : '"DbRenamed", "Db\\DbRenamed.sqlproj"');
        expect(text).not.toMatch(/Db[\\/]Db\.sqlproj/);
        for (const project of solution.projects.values()) {
            while (!project.isInitialized) {
                await new Promise(resolve => setTimeout(resolve, 5));
            }
        }
        const renamed = (await projectNodes()).find(node => node.name === 'DbRenamed');
        expect(renamed).toEqual(expect.objectContaining({ projectKind: 'sql', contextValue: MSBUILD_PROJECT }));
        expect((await projectNodes()).some(node => node.name === 'Db')).toBe(false);
    });

    it('without an MSBuild evaluation the tree shows the files in the project\'s folder and the node says so', async () => {
        jest.spyOn(ProjectItemsService.instance, 'failed').mockImplementation(projectPath => projectPath.endsWith('.dcproj'));
        expect(await rootNames('Compose/docker-compose.dcproj')).toContain('docker-compose.yml');
        const nodes = await projectNodes();
        expect(nodes.find(node => node.name === 'docker-compose')?.filesFromDisk).toBe(true);
        expect(nodes.find(node => node.name === 'Db')?.filesFromDisk).toBeFalsy();
    });
});
