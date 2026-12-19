// DotRush (nromanov.dotrush) as the C# backend (issue #27): its server loads what `dotrush.roslyn.projectOrSolutionFiles` names (a
// workspace setting, an array; DotRush's own picker writes absolute paths, relative ones are read from the first workspace folder, its
// working directory) and reloads on `dotrush.reloadWorkspace`. Open Solution... and Unload Project hand the solution or the filter to it.
import * as path from 'path';

const mock = {
    value: undefined as string[] | undefined,
    writes: [] as [string, unknown, unknown][],
    folders: [] as { uri: { fsPath: string } }[],
    installed: ['nromanov.dotrush'] as string[],
    active: true,
    commands: [] as unknown[][],
    infos: [] as string[],
    choice: 'Load' as string | undefined,
    solutions: [] as string[],
};
jest.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() { return mock.folders; },
        getConfiguration: (section: string) => ({
            get: (key: string, fallback: unknown) => section === 'dotrush' && key === 'roslyn.projectOrSolutionFiles' ? mock.value ?? fallback : fallback,
            update: async (key: string, value: unknown, target: unknown) => { mock.writes.push([`${section}.${key}`, value, target]); },
        }),
    },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    extensions: { getExtension: (id: string) => mock.installed.includes(id) ? { id, isActive: mock.active } : undefined },
    window: {
        showInformationMessage: async (message: string, ...items: string[]) => { mock.infos.push(message); return items.find(i => i === mock.choice); },
    },
    commands: { executeCommand: async (...args: unknown[]) => { mock.commands.push(args); } },
    Uri: { file: (p: string) => ({ fsPath: p, toString: () => `file://${p}` }) },
}), { virtual: true });
jest.mock('../../../../services/solution/solutionDiscovery', () => ({
    SolutionDiscovery: { findSolutionFiles: async () => mock.solutions },
}));

const unloaded = { list: [] as string[] };
jest.mock('../../../../services/solution/unloadedProjects', () => ({
    UnloadedProjects: { list: () => unloaded.list, isUnloaded: (_s: string, p: string) => unloaded.list.includes(p) },
}));

import * as fs from 'fs';
import * as os from 'os';
import { applyUnloadedToLanguageServer, offerLanguageServerSolution, readDotRushSolution, writeDotRushSolution } from '../../../../services/shared/languageServerSolutionVsCode';

describe('Unload Project with DotRush as the backend', () => {
    let folder: string;
    beforeEach(() => {
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dotrush-unload-'));
        Object.assign(mock, { value: undefined, writes: [], folders: [{ uri: { fsPath: folder } }], commands: [], infos: [], active: true, solutions: [path.join(folder, 'Contoso.slnx')] });
    });
    afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

    it('names the solution filter without the unloaded project in DotRush\'s setting and reloads its workspace', async () => {
        const solution = path.join(folder, 'Contoso.slnx');
        const core = path.join(folder, 'src', 'Core', 'Core.csproj');
        const tests = path.join(folder, 'tests', 'Core.Tests', 'Core.Tests.csproj');
        unloaded.list = [tests];
        await applyUnloadedToLanguageServer(solution, [core, tests]);
        expect(mock.writes).toEqual([['dotrush.roslyn.projectOrSolutionFiles', ['.vs/Contoso/Contoso.slnf'], 2]]);
        expect(mock.commands).toEqual([['dotrush.reloadWorkspace']]);
        const filter = fs.readFileSync(path.join(folder, '.vs', 'Contoso', 'Contoso.slnf'), 'utf8');
        expect(filter).toContain('Core.csproj');
        expect(filter).not.toContain('Core.Tests.csproj');
    });

    it('after the last reload removes the setting again and reloads', async () => {
        mock.value = ['.vs/Contoso/Contoso.slnf'];
        unloaded.list = [];
        await applyUnloadedToLanguageServer(path.join(folder, 'Contoso.slnx'), []);
        expect(mock.writes).toEqual([['dotrush.roslyn.projectOrSolutionFiles', undefined, 2]]);
        expect(mock.commands).toEqual([['dotrush.reloadWorkspace']]);
    });
});

const repo = path.resolve('/repo');

describe('dotrush.roslyn.projectOrSolutionFiles', () => {
    beforeEach(() => Object.assign(mock, { value: undefined, writes: [], folders: [{ uri: { fsPath: repo } }], commands: [], infos: [], choice: 'Load', active: true }));

    it('a single folder: written to the workspace as a one-element array, relative', async () => {
        await writeDotRushSolution(repo, 'src/App.slnx');
        expect(mock.writes).toEqual([['dotrush.roslyn.projectOrSolutionFiles', ['src/App.slnx'], 2]]);
    });

    it('a multi-root workspace: absolute (DotRush resolves relative paths from the first folder only)', async () => {
        mock.folders.push({ uri: { fsPath: path.resolve('/other') } });
        await writeDotRushSolution(repo, 'src/App.slnx');
        expect(mock.writes).toEqual([['dotrush.roslyn.projectOrSolutionFiles', [path.join(repo, 'src/App.slnx')], 2]]);
    });

    it('removing it writes undefined', async () => {
        await writeDotRushSolution(repo, undefined);
        expect(mock.writes).toEqual([['dotrush.roslyn.projectOrSolutionFiles', undefined, 2]]);
    });

    it('reads its first entry relative to the folder (DotRush\'s own picker writes absolute paths)', () => {
        mock.value = [path.join(repo, 'src', 'App.slnx')];
        expect(readDotRushSolution(repo)).toBe('src/App.slnx');
        mock.value = ['App.slnx'];
        expect(readDotRushSolution(repo)).toBe('App.slnx');
        mock.value = [];
        expect(readDotRushSolution(repo)).toBe('');
    });
});

describe('Open Solution... with DotRush as the backend', () => {
    beforeEach(() => Object.assign(mock, {
        value: undefined, writes: [], folders: [{ uri: { fsPath: repo } }], commands: [], infos: [], choice: 'Load', active: true,
        solutions: [path.join(repo, 'Contoso.slnx'), path.join(repo, 'Core.slnx')],
    }));

    it('asks, names the solution in DotRush\'s setting and reloads its workspace', async () => {
        await offerLanguageServerSolution(path.join(repo, 'Core.slnx'), []);
        expect(mock.infos).toEqual([expect.stringContaining('dotrush.roslyn.projectOrSolutionFiles')]);
        expect(mock.writes).toEqual([['dotrush.roslyn.projectOrSolutionFiles', ['Core.slnx'], 2]]);
        expect(mock.commands).toEqual([['dotrush.reloadWorkspace']]);
    });

    it('nothing when DotRush already loads it', async () => {
        mock.value = [path.join(repo, 'Core.slnx')];
        await offerLanguageServerSolution(path.join(repo, 'Core.slnx'), []);
        expect(mock.infos).toEqual([]);
        expect(mock.writes).toEqual([]);
    });

    it('a C# extension installed too: dotnet.defaultSolution as before, not DotRush\'s setting', async () => {
        mock.installed = ['ms-dotnettools.csharp', 'nromanov.dotrush'];
        try {
            await offerLanguageServerSolution(path.join(repo, 'Core.slnx'), []);
            expect(mock.writes).toEqual([['dotnet.defaultSolution', 'Core.slnx', 2]]);
            expect(mock.commands).toEqual([['dotnet.restartServer']]);
        } finally {
            mock.installed = ['nromanov.dotrush'];
        }
    });
});
