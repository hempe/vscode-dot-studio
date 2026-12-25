import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = { picks: 0, escape: false, held: undefined as Promise<void> | undefined };
vi.mock('vscode', () => ({
    window: {
        showQuickPick: async (items: any[]) => { ui.picks++; await ui.held; return ui.escape ? undefined : items[1]; },
    },
}), { virtual: true });

import { SolutionDiscovery } from '../../../../services/solution/solutionDiscovery';

/** Waits for a condition with a deadline */
async function until(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 2000;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

describe('SolutionDiscovery.findSolutionFiles', () => {
    let root: string;
    const touch = (relative: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '');
        return file;
    };

    beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-'))); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('finds a solution in the opened folder', async () => {
        const app = touch('App.slnx');
        touch('src/Other.sln');
        expect(await SolutionDiscovery.findSolutionFiles(root)).toEqual([app]);
    });

    it('offers all solutions of the opened folder', async () => {
        const a = touch('A.sln');
        const b = touch('B.slnx');
        expect(await SolutionDiscovery.findSolutionFiles(root)).toEqual([a, b]);
    });

    it('looks in subfolders when the opened folder has none (src/App.sln), shallow ones first', async () => {
        const deep = touch('samples/demo/Demo.sln');
        const src = touch('src/App.sln');
        touch('node_modules/pkg/Wrong.sln');
        touch('src/App/bin/Debug/Copied.sln');
        touch('.git/Weird.sln');
        touch('a/b/c/d/TooDeep.sln');

        expect(await SolutionDiscovery.findSolutionFiles(root)).toEqual([src, deep]);
    });

    it('finds nothing in a folder without solutions', async () => {
        touch('README.md');
        expect(await SolutionDiscovery.findSolutionFiles(root)).toEqual([]);
        expect(await SolutionDiscovery.findSolutionFiles(path.join(root, 'missing'))).toEqual([]);
    });
});

describe('SolutionDiscovery.findSolutionFilters', () => {
    let root: string;
    const touch = (relative: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '');
        return file;
    };

    beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-'))); });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('finds the solution filters (.slnf) the same way, and findSolutionFiles never returns them', async () => {
        touch('App.sln');
        const web = touch('Web.slnf');
        const api = touch('Api.SLNF');
        touch('node_modules/pkg/Wrong.slnf');

        expect(await SolutionDiscovery.findSolutionFilters(root)).toEqual([api, web]);
        expect(await SolutionDiscovery.findSolutionFiles(root)).toEqual([path.join(root, 'App.sln')]);
    });

    it('looks in subfolders, up to maxDepth', async () => {
        const src = touch('src/Web.slnf');
        touch('a/b/c/d/TooDeep.slnf');
        expect(await SolutionDiscovery.findSolutionFilters(root)).toEqual([src]);
        expect(await SolutionDiscovery.findSolutionFilters(root, 6)).toEqual([src, path.join(root, 'a/b/c/d/TooDeep.slnf')]);
    });
});

describe('SolutionDiscovery.discoverAndSelectSolution', () => {
    let root: string;
    const state = new Map<string, unknown>();
    const touch = (relative: string) => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, '');
        return file;
    };

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-')));
        state.clear();
        ui.picks = 0;
        ui.escape = false;
        ui.held = undefined;
        SolutionDiscovery.initialize({ get: (key: string) => state.get(key), update: async (key: string, value: unknown) => { state.set(key, value); } } as any);
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('asks once which of several solutions to open, then remembers it', async () => {
        touch('A.sln');
        const b = touch('B.slnx');

        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBe(b);
        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBe(b);
        expect(ui.picks).toBe(1);
    });

    // #212: closed with Escape, the pick came back at every refresh of the tree (a project or solution file changed)
    it('does not ask again after the pick was closed, until the solution files change', async () => {
        touch('A.sln');
        const b = touch('B.slnx');
        ui.escape = true;

        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBeNull();
        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBeNull();
        expect(ui.picks).toBe(1);

        // another solution file: asked again
        touch('C.sln');
        ui.escape = false;
        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBe(b);
        expect(ui.picks).toBe(2);
    });

    // Windows CI (run 51750909277): a second refresh of the tree while the pick was open showed a second pick, which came up again
    // after Escape on the first
    it('a refresh while the pick is open waits for its answer instead of asking twice', async () => {
        touch('A.sln');
        touch('B.slnx');
        ui.escape = true;
        let close!: () => void;
        ui.held = new Promise<void>(resolve => { close = resolve; });
        const find = SolutionDiscovery.findSolutionFiles.bind(SolutionDiscovery);
        let searched = 0;
        const spy = vi.spyOn(SolutionDiscovery, 'findSolutionFiles').mockImplementation(async (...args) => {
            const found = await find(...args);
            searched++;
            return found;
        });

        const first = SolutionDiscovery.discoverAndSelectSolution(root);
        await until(() => ui.picks === 1);
        // the second refresh has found the same solutions while the pick is open
        const second = SolutionDiscovery.discoverAndSelectSolution(root);
        await until(() => searched === 2);
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: the second call past its search reaches the pick (no timer, no I/O)
        close();
        expect(await Promise.all([first, second])).toEqual([null, null]);
        spy.mockRestore();
        expect(ui.picks).toBe(1);
        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBeNull();
        expect(ui.picks).toBe(1);
    });

    // #142: the user opened a folder, not one of the solutions below it
    it('solutions only in subfolders are not opened or asked for', async () => {
        touch('src/A.sln');
        touch('samples/B.slnx');
        let none = 0;

        expect(await SolutionDiscovery.discoverAndSelectSolution(root, () => { none++; })).toBeNull();
        expect(none).toBe(1);
        expect(ui.picks).toBe(0);
    });

    it('opens the solution chosen with Open Solution, even outside the search, while it exists', async () => {
        touch('App.sln');
        const elsewhere = touch('deep/a/b/c/d/Other.slnx');
        await SolutionDiscovery.remember(elsewhere);

        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBe(elsewhere);
        fs.rmSync(elsewhere);
        expect(await SolutionDiscovery.discoverAndSelectSolution(root)).toBe(path.join(root, 'App.sln'));
    });

    it('looks in every folder of a multi-root workspace', async () => {
        const second = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-')));
        try {
            touch('Web.slnx');
            const api = path.join(second, 'Api.sln');
            fs.writeFileSync(api, '');

            expect(await SolutionDiscovery.discoverAndSelectSolution([root, second])).toBe(api);
            expect(ui.picks).toBe(1);
        } finally {
            fs.rmSync(second, { recursive: true, force: true });
        }
    });
});

