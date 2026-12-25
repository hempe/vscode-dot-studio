// Folders and files without a solution: what the Solution Explorer opens
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = { offered: 0, picks: 0 };
vi.mock('vscode', () => ({
    window: {
        showQuickPick: async (items: any[]) => { ui.picks++; return items[1]; },
        showInformationMessage: async () => { ui.offered++; return undefined; },
        showWarningMessage: async () => { ui.offered++; return undefined; },
        showErrorMessage: async () => { ui.offered++; return undefined; },
    },
    commands: { executeCommand: async () => undefined },
}), { virtual: true });

import { SolutionDiscovery } from '../../../../services/solution/solutionDiscovery';
import { recordPendingOpen } from '../../../../services/solution/pendingOpen';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

describe('SolutionDiscovery.discover', () => {
    let root: string;
    let globalState: Memento;
    const folders: string[] = [];
    const newFolder = () => {
        const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'discover-')));
        folders.push(folder);
        return folder;
    };
    const touchIn = (folder: string, relative: string) => {
        const file = path.join(folder, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '<Project />');
        return file;
    };
    const touch = (relative: string) => touchIn(root, relative);

    beforeEach(() => {
        root = newFolder();
        globalState = new Memento();
        SolutionDiscovery.initialize(new Memento() as never, globalState as never);
        ui.offered = 0;
        ui.picks = 0;
    });
    afterEach(() => {
        for (const folder of folders.splice(0)) {
            fs.rmSync(folder, { recursive: true, force: true });
        }
    });

    it('a folder with projects and no solution gives them all as a temporary solution', async () => {
        const a = touch('src/A/A.csproj');
        const b = touch('src/B/B.fsproj');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'temporary', key: root, name: path.basename(root), projects: [a, b] });
        expect(ui.offered).toBe(0);
    });

    it('a pending project file gives exactly that project, even next to others', async () => {
        const a = touch('src/A/A.csproj');
        touch('src/B/B.csproj');
        await recordPendingOpen(globalState, root, a);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'temporary', key: a, name: 'A', projects: [a] });
    });

    it('a pending solution file is opened as it is, also when there are others', async () => {
        const one = touch('One.slnx');
        touch('Two.slnx');
        await recordPendingOpen(globalState, root, one);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: one });
    });

    it('a pending solution filter (.slnf) is opened as a solution: the solution service reads it', async () => {
        touch('App.slnx');
        const filter = touch('Web.slnf');
        await recordPendingOpen(globalState, root, filter);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: filter });
    });

    it('a folder with a solution and a filter opens the solution, like Visual Studio never opens a filter by itself', async () => {
        const sln = touch('App.sln');
        touch('App.slnf');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: sln });
        expect(ui.offered).toBe(0);
    });

    it('a folder with a solution opens that solution', async () => {
        const sln = touch('App.sln');
        touch('src/A/A.csproj');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: sln });
    });

    // #142, case 1: several solutions directly in the folder: asked once, then the choice opens without asking
    it('several solutions directly in the folder are asked for once, then the choice is remembered', async () => {
        touch('A.sln');
        const b = touch('B.slnx');
        touch('src/C.sln');
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: b });
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: b });
        expect(ui.picks).toBe(1);
    });

    // #142, case 2: the user opened a folder, not a solution
    it('a folder with one solution only in a subfolder is a plain folder: nothing opens, nothing is asked or shown', async () => {
        touch('src/App.sln');
        touch('src/App/App.csproj');
        expect(await SolutionDiscovery.discover([root])).toBeNull();
        expect(ui.picks).toBe(0);
        expect(ui.offered).toBe(0);
    });

    it('a folder with several solutions only in subfolders asks nothing and shows nothing', async () => {
        touch('one/One.sln');
        touch('two/Two.slnx');
        touch('two/Two/Two.csproj');
        expect(await SolutionDiscovery.discover([root])).toBeNull();
        expect(await SolutionDiscovery.discover([root])).toBeNull();
        expect(ui.picks).toBe(0);
        expect(ui.offered).toBe(0);
    });

    it('a solution chosen with Open Solution in a subfolder opens again next time', async () => {
        const chosen = touch('src/App.sln');
        await SolutionDiscovery.remember(chosen);
        expect(await SolutionDiscovery.discover([root])).toEqual({ kind: 'solution', solutionPath: chosen });
    });

    // #142, case 4
    it('a folder without solutions or projects opens nothing and shows no notification', async () => {
        touch('readme.txt');
        expect(await SolutionDiscovery.discover([root])).toBeNull();
        expect(await SolutionDiscovery.discover([root])).toBeNull();
        expect(ui.offered).toBe(0);
        expect(ui.picks).toBe(0);
    });

    describe('multi-root workspaces (the rule per folder)', () => {
        it('a solution directly in any folder opens', async () => {
            const second = newFolder();
            touch('src/Web.slnx');
            const api = touchIn(second, 'Api.sln');
            expect(await SolutionDiscovery.discover([root, second])).toEqual({ kind: 'solution', solutionPath: api });
            expect(ui.picks).toBe(0);
        });

        it('solutions directly in two folders are asked for once', async () => {
            const second = newFolder();
            touch('Web.slnx');
            const api = touchIn(second, 'Api.sln');
            expect(await SolutionDiscovery.discover([root, second])).toEqual({ kind: 'solution', solutionPath: api });
            expect(await SolutionDiscovery.discover([root, second])).toEqual({ kind: 'solution', solutionPath: api });
            expect(ui.picks).toBe(1);
        });

        it('the projects of folders without any solution open as the temporary solution; a folder with solutions below lends none', async () => {
            const second = newFolder();
            touch('src/Web.slnx');
            touch('src/Web/Web.csproj');
            const tool = touchIn(second, 'Tool/Tool.csproj');
            expect(await SolutionDiscovery.discover([root, second]))
                .toEqual({ kind: 'temporary', key: second, name: path.basename(second), projects: [tool] });
            expect(ui.offered).toBe(0);
        });

        it('folders with solutions only below and folders without anything open nothing', async () => {
            const second = newFolder();
            touch('src/Web.slnx');
            touchIn(second, 'readme.txt');
            expect(await SolutionDiscovery.discover([root, second])).toBeNull();
            expect(ui.offered).toBe(0);
            expect(ui.picks).toBe(0);
        });
    });
});
