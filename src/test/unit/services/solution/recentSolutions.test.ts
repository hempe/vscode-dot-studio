// Visual Studio's File > Recent Projects and Solutions: the list and opening an entry of it
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const vs = {
    folders: [] as string[],
    executed: [] as Array<{ command: string; args: unknown[] }>,
    warnings: [] as string[],
    infos: [] as string[],
    answer: undefined as string | undefined,
    pick: undefined as any,
};
vi.mock('vscode', () => ({
    workspace: {
        getWorkspaceFolder: (uri: { fsPath: string }) => vs.folders.find(folder => uri.fsPath.startsWith(folder + require('path').sep))
            ? { uri: { fsPath: vs.folders[0] } } : undefined,
        getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        get workspaceFolders() { return vs.folders.map(folder => ({ uri: { fsPath: folder } })); },
    },
    window: {
        showWarningMessage: async (message: string) => { vs.warnings.push(message); return vs.answer; },
        showInformationMessage: async (message: string) => { vs.infos.push(message); return undefined; },
        createQuickPick: () => {
            const handlers: Record<string, (event?: unknown) => void> = {};
            vs.pick = {
                items: [], selectedItems: [], handlers,
                onDidTriggerItemButton: (h: (e: unknown) => void) => { handlers.button = h; },
                onDidAccept: (h: () => void) => { handlers.accept = h; },
                onDidHide: (h: () => void) => { handlers.hide = h; },
                show: vi.fn(), hide: () => handlers.hide?.(), dispose: vi.fn(),
            };
            return vs.pick;
        },
    },
    commands: { executeCommand: async (command: string, ...args: unknown[]) => { vs.executed.push({ command, args }); } },
    Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
    ThemeIcon: class { constructor(readonly id: string) {} },
    QuickPickItemKind: { Separator: -1 },
}), { virtual: true });

import { RecentSolutions } from '../../../../services/solution/recentSolutions';
import { openRecent, pickRecentSolution } from '../../../../services/solution/recentSolutionsCommand';
import { takePendingOpen } from '../../../../services/solution/pendingOpen';

class Memento {
    values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

/** Waits for a condition (the quick pick's handlers run their work without being awaited) */
async function until(condition: () => boolean): Promise<void> {
    const deadline = Date.now() + 2000;
    while (!condition()) {
        if (Date.now() > deadline) {
            throw new Error('timed out');
        }
        await new Promise(resolve => setTimeout(resolve, 5));
    }
}

describe('RecentSolutions', () => {
    let state: Memento;
    let limit: number;

    beforeEach(() => {
        state = new Memento();
        limit = 10;
        RecentSolutions.initialize(state, () => limit);
    });

    it('lists the files opened, newest first, each once', async () => {
        await RecentSolutions.add('/a/A.sln');
        await RecentSolutions.add('/b/B.slnx');
        await RecentSolutions.add('/c/Web.slnf');
        await RecentSolutions.add('/b/B.slnx');
        expect(RecentSolutions.list()).toEqual(['/b/B.slnx', '/c/Web.slnf', '/a/A.sln']);
    });

    it('shows a Windows path with the drive letter in upper case, as Explorer and Visual Studio write it (VS Code gives c:\\...)', async () => {
        await RecentSolutions.add('c:\\Users\\me\\Beta\\Beta.slnx');
        await RecentSolutions.setPinned('d:\\Work\\Alpha.sln', true);
        expect(RecentSolutions.list()).toEqual(['D:\\Work\\Alpha.sln', 'C:\\Users\\me\\Beta\\Beta.slnx']);
    });

    it('keeps at most the setting\'s number; 0 keeps none', async () => {
        limit = 3;
        for (const name of ['A', 'B', 'C', 'D', 'E']) {
            await RecentSolutions.add(`/${name}/${name}.sln`);
        }
        expect(RecentSolutions.list()).toEqual(['/E/E.sln', '/D/D.sln', '/C/C.sln']);
        limit = 2;
        expect(RecentSolutions.list()).toEqual(['/E/E.sln', '/D/D.sln']);
        limit = 0;
        expect(RecentSolutions.list()).toEqual([]);
        await RecentSolutions.add('/F/F.sln');
        expect(RecentSolutions.list()).toEqual([]);
    });

    it('takes a file off the list and tells the listeners', async () => {
        const changed = vi.fn();
        const listener = RecentSolutions.onDidChange(changed);
        await RecentSolutions.add('/a/A.sln');
        await RecentSolutions.add('/b/B.sln');
        await RecentSolutions.remove('/a/A.sln');
        expect(RecentSolutions.list()).toEqual(['/b/B.sln']);
        expect(changed).toHaveBeenCalledTimes(3);
        listener.dispose();
        await RecentSolutions.remove('/b/B.sln');
        expect(changed).toHaveBeenCalledTimes(3);
        expect(RecentSolutions.has('/b/B.sln')).toBe(false);
    });

    it('Pin to Top: pinned ones first and kept, not counted against the setting, not moved by opening them; Unpin puts it back', async () => {
        limit = 2;
        await RecentSolutions.add('/a/A.sln');
        await RecentSolutions.add('/b/B.sln');
        await RecentSolutions.setPinned('/a/A.sln', true);
        await RecentSolutions.add('/c/C.sln');
        await RecentSolutions.add('/d/D.sln');
        expect(RecentSolutions.entries()).toEqual([
            { file: '/a/A.sln', pinned: true }, { file: '/d/D.sln', pinned: false }, { file: '/c/C.sln', pinned: false },
        ]);
        await RecentSolutions.setPinned('/c/C.sln', true);
        await RecentSolutions.add('/a/A.sln');
        expect(RecentSolutions.list()).toEqual(['/a/A.sln', '/c/C.sln', '/d/D.sln']);
        await RecentSolutions.setPinned('/a/A.sln', false);
        expect(RecentSolutions.entries()).toEqual([
            { file: '/c/C.sln', pinned: true }, { file: '/a/A.sln', pinned: false }, { file: '/d/D.sln', pinned: false },
        ]);
        await RecentSolutions.remove('/c/C.sln');
        expect(RecentSolutions.list()).toEqual(['/a/A.sln', '/d/D.sln']);
        limit = 0;
        expect(RecentSolutions.list()).toEqual([]);
    });

    it('ignores what is not a list of paths in the state', () => {
        state.values.set('shinobi.recentSolutions', [42, '/a/A.sln', null]);
        expect(RecentSolutions.list()).toEqual(['/a/A.sln']);
        state.values.set('shinobi.recentSolutions', 'oops');
        expect(RecentSolutions.list()).toEqual([]);
    });
});

describe('opening a recent solution', () => {
    let root: string;
    let state: Memento;
    const write = (relative: string, text = '') => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'recent-'));
        state = new Memento();
        RecentSolutions.initialize(state, () => 10);
        Object.assign(vs, { folders: [], executed: [], warnings: [], infos: [], answer: undefined, pick: undefined });
    });

    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    it('in a folder of this window: opens it in the Solution Explorer, as Open Solution... does', async () => {
        const solution = write('repo/App.sln');
        vs.folders = [path.join(root, 'repo')];
        await openRecent(solution, state);
        expect(vs.executed).toEqual([{ command: 'shinobi.solution.openInSolutionExplorer', args: [{ scheme: 'file', fsPath: solution }] }]);
    });

    it('in another folder: the window reopens on its folder, where that solution opens', async () => {
        const solution = write('other/Shop.slnx');
        vs.folders = [path.join(root, 'repo')];
        await openRecent(solution, state);
        expect(vs.executed).toEqual([{ command: 'vscode.openFolder', args: [{ scheme: 'file', fsPath: path.join(root, 'other') }, { forceReuseWindow: true }] }]);
        expect(await takePendingOpen(state, path.join(root, 'other'))).toBe(solution);
    });

    it('a project in another folder opens with the solution next to it that lists it', async () => {
        const project = write('other/Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        const solution = write('other/Shop.slnx', '<Solution>\n  <Project Path="Api/Api.csproj" />\n</Solution>\n');
        await openRecent(project, state);
        expect(await takePendingOpen(state, path.join(root, 'other'))).toBe(solution);
    });

    it('a file that is gone: asks, and takes it off the list on Remove', async () => {
        const gone = path.join(root, 'gone', 'Old.sln');
        await RecentSolutions.add(gone);
        vs.answer = 'Remove from List';
        await openRecent(gone, state);
        expect(vs.warnings[0]).toContain('Old.sln no longer exists');
        expect(RecentSolutions.list()).toEqual([]);
        expect(vs.executed).toEqual([]);
    });

    it('a file that is gone stays on the list when the question is closed', async () => {
        const gone = path.join(root, 'gone', 'Old.sln');
        await RecentSolutions.add(gone);
        await openRecent(gone, state);
        expect(RecentSolutions.list()).toEqual([gone]);
    });

    it('the list: name and folder, newest first; picking one opens it', async () => {
        const a = write('repo/A.sln');
        const b = write('repo/sub/B.slnx');
        vs.folders = [path.join(root, 'repo')];
        await RecentSolutions.add(a);
        await RecentSolutions.add(b);
        const done = pickRecentSolution(state);
        await until(() => !!vs.pick?.handlers.accept);
        expect(vs.pick.items.map((item: { label: string; description: string }) => [item.label, item.description]))
            .toEqual([['B.slnx', path.join(root, 'repo', 'sub')], ['A.sln', path.join(root, 'repo')]]);
        vs.pick.selectedItems = [vs.pick.items[1]];
        vs.pick.handlers.accept();
        await done;
        expect(vs.executed).toEqual([{ command: 'shinobi.solution.openInSolutionExplorer', args: [{ scheme: 'file', fsPath: a }] }]);
    });

    it("the list's x button takes an entry off; the last one gone closes the list", async () => {
        const a = write('repo/A.sln');
        await RecentSolutions.add(a);
        const done = pickRecentSolution(state);
        await until(() => !!vs.pick?.handlers.button);
        expect(vs.pick.items[0].buttons.map((button: { tooltip: string }) => button.tooltip)).toEqual(['Pin to Top', 'Open in New Window', 'Remove from List']);
        vs.pick.handlers.button({ item: vs.pick.items[0], button: vs.pick.items[0].buttons[2] });
        await done;
        await until(() => RecentSolutions.list().length === 0);
        expect(vs.executed).toEqual([]);
    });

    it('the pin button pins an entry: Pinned and Recent headings, the pinned one first with Unpin', async () => {
        const a = write('repo/A.sln');
        const b = write('repo/B.sln');
        await RecentSolutions.add(a);
        await RecentSolutions.add(b);
        const done = pickRecentSolution(state);
        await until(() => !!vs.pick?.handlers.button);
        vs.pick.handlers.button({ item: vs.pick.items[1], button: vs.pick.items[1].buttons[0] });
        await until(() => vs.pick.items.length === 4);
        expect(vs.pick.items.map((item: { label: string; kind?: number }) => item.kind === -1 ? `-- ${item.label}` : item.label)).toEqual(['-- Pinned', 'A.sln', '-- Recent', 'B.sln']);
        expect(vs.pick.items[1].buttons[0].tooltip).toBe('Unpin');
        vs.pick.hide();
        await done;
        expect(RecentSolutions.entries()[0]).toEqual({ file: a, pinned: true });
    });

    it('Open in New Window: a new window on the file\'s folder; this window stays', async () => {
        const solution = write('other/App.sln');
        vs.folders = [path.join(root, 'repo')];
        await RecentSolutions.add(solution);
        const done = pickRecentSolution(state);
        await until(() => !!vs.pick?.handlers.button);
        vs.pick.handlers.button({ item: vs.pick.items[0], button: vs.pick.items[0].buttons[1] });
        await done;
        expect(vs.executed).toEqual([{ command: 'vscode.openFolder', args: [{ scheme: 'file', fsPath: path.join(root, 'other') }, { forceNewWindow: true }] }]);
        expect(await takePendingOpen(state, path.join(root, 'other'))).toBe(solution);
    });

    it('Open in New Window on the folder this window has open: opens here (VS Code opens a folder in one window only)', async () => {
        const solution = write('repo/App.sln');
        vs.folders = [path.join(root, 'repo')];
        await openRecent(solution, state, { newWindow: true });
        expect(vs.executed).toEqual([{ command: 'shinobi.solution.openInSolutionExplorer', args: [{ scheme: 'file', fsPath: solution }] }]);
    });

    it('an empty list says how it fills', async () => {
        await pickRecentSolution(state);
        expect(vs.infos[0]).toContain('No recent projects or solutions yet');
        expect(vs.pick).toBeUndefined();
    });
});
