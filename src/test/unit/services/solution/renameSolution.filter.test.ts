// Renaming the solution while a solution filter is open: the filter follows the new name and stays open
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({
    window: { showErrorMessage: async () => undefined, showWarningMessage: async () => undefined, showInformationMessage: async () => undefined },
    commands: { executeCommand: async () => undefined },
    workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }), textDocuments: [] },
    Uri: { file: (p: string) => ({ fsPath: p }) },
}), { virtual: true });

const mockOpened: string[] = [];
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => undefined,
        openSolution: async (p: string) => { mockOpened.push(p); return null; },
    },
}));

import { renameSolution } from '../../../../services/solution/actions/renameActions';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';
import { filterHash, readSolutionFilter } from '../../../../services/solution/solutionFilter';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return (this.values.has(key) ? this.values.get(key) : fallback) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('renaming the solution', () => {
    let dir: string;
    let slnx: string;
    let renamed: string;
    let filter: string;
    let web: string;
    let api: string;

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'rename-filter-')));
        slnx = path.join(dir, 'App.slnx');
        renamed = path.join(dir, 'Shop.slnx');
        filter = path.join(dir, 'Web.slnf');
        web = path.join(dir, 'Web', 'Web.csproj');
        api = path.join(dir, 'Api', 'Api.csproj');
        fs.writeFileSync(slnx, '<Solution />\n');
        UnloadedProjects.initialize(new Memento() as never);
        mockOpened.length = 0;
    });
    afterEach(() => {
        UnloadedProjects.closeFilter(slnx);
        UnloadedProjects.closeFilter(renamed);
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('with a filter open: the filter names the new solution, keeps its projects and is opened again, with its session', async () => {
        const content = JSON.stringify({ solution: { path: 'App.slnx', projects: ['Web\\Web.csproj'] } }, null, 2);
        fs.writeFileSync(filter, content);
        UnloadedProjects.openFilter(slnx, filter, [web], [web, api], filterHash(content));
        await UnloadedProjects.setUnloadedMany(slnx, [web], true); // the session: both unloaded now

        await renameSolution(slnx, 'Shop');

        expect(mockOpened).toEqual([filter]);
        const read = await readSolutionFilter(filter);
        expect(read).toEqual({ solutionPath: renamed, projects: [web] });
        expect(JSON.parse(fs.readFileSync(filter, 'utf8')).solution.projects).toEqual(['Web\\Web.csproj']);
        // The session stays: the filter opened again finds what the user had unloaded
        UnloadedProjects.closeFilter(slnx);
        UnloadedProjects.openFilter(renamed, filter, read.projects, [web, api], filterHash(fs.readFileSync(filter, 'utf8')));
        expect(UnloadedProjects.list(renamed).sort()).toEqual([api, web].sort());
    });

    it('without a filter: the unloaded projects move to the new name', async () => {
        await UnloadedProjects.setUnloadedMany(slnx, [api], true);

        await renameSolution(slnx, 'Shop');

        expect(mockOpened).toEqual([renamed]);
        expect(UnloadedProjects.list(renamed)).toEqual([api]);
        expect(UnloadedProjects.list(slnx)).toEqual([]);
    });
});
