// Opening a solution filter (.slnf): its solution opens with only the filter's projects loaded, and the filter is remembered
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = {
    errors: [] as string[],
};

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    return {
        EventEmitter,
        commands: { executeCommand: async () => undefined },
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: { createFileSystemWatcher: () => watcher, workspaceFolders: undefined, getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        window: {
            showErrorMessage: async (message: string) => { ui.errors.push(message); },
            showInformationMessage: async () => undefined,
            showWarningMessage: async () => undefined,
        },
    };
});

vi.mock('../../../../services/solution/slnxMigration', () => ({
    offerSlnxMigration: vi.fn(async () => undefined),
}));

vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { waitFor } from '@testing-library/react';
import { SolutionService } from '../../../../services/solution/solutionService';
import { SolutionDiscovery } from '../../../../services/solution/solutionDiscovery';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';
import { UnloadedVisibility } from '../../../../services/solution/unloadedVisibility';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { offerSlnxMigration } from '../../../../services/solution/slnxMigration';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string, fallback?: T): T | undefined { return (this.values.has(key) ? this.values.get(key) : fallback) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

const PROJECT = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';

describe('SolutionService.openSolution with a solution filter', () => {
    let dir: string;
    let slnx: string;
    let web: string;
    let api: string;
    let filter: string;
    let remembered: string[];
    let evaluate: MockInstance;

    beforeEach(() => {
        evaluate = vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'solution-filter-')));
        slnx = path.join(dir, 'App.slnx');
        web = path.join(dir, 'Web', 'Web.csproj');
        api = path.join(dir, 'Api', 'Api.csproj');
        filter = path.join(dir, 'Web.slnf');
        for (const project of [web, api]) {
            fs.mkdirSync(path.dirname(project), { recursive: true });
            fs.writeFileSync(project, PROJECT);
        }
        fs.writeFileSync(slnx, '<Solution>\n  <Project Path="Api/Api.csproj" />\n  <Project Path="Web/Web.csproj" />\n</Solution>\n');
        fs.writeFileSync(filter, JSON.stringify({ solution: { path: 'App.slnx', projects: ['Web\\Web.csproj'] } }, null, 2));
        UnloadedProjects.initialize(new Memento() as never);
        remembered = [];
        vi.spyOn(SolutionDiscovery, 'remember').mockImplementation(async file => { remembered.push(file); });
        ui.errors = [];
        vi.mocked(offerSlnxMigration).mockClear();
    });

    afterEach(() => {
        SolutionService.dispose();
        UnloadedProjects.closeFilter(slnx);
        UnloadedVisibility.set(undefined);
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('opens the filter\'s solution with only the filter\'s projects loaded and remembers the filter', async () => {
        let unloadedWhenActive: string[] | undefined;
        const listening = SolutionService.onDidChangeActiveSolution(() => {
            unloadedWhenActive ??= SolutionService.getActiveSolution() && UnloadedProjects.list(slnx);
        });

        const solution = await SolutionService.openSolution(filter);
        listening.dispose();

        expect(solution?.solutionPath).toBe(slnx);
        expect(SolutionService.getActiveSolution()).toBe(solution);
        expect(UnloadedProjects.activeFilter(slnx)?.filterPath).toBe(filter);
        expect(UnloadedProjects.list(slnx)).toEqual([api]);
        // The first tree already hides them
        expect(unloadedWhenActive).toEqual([api]);
        expect(remembered).toEqual([filter]);
        expect(ui.errors).toEqual([]);
    });

    it('never asks MSBuild to evaluate a project outside the filter', async () => {
        await SolutionService.openSolution(filter);
        await waitFor(() => expect(evaluate).toHaveBeenCalledWith(web));
        expect(evaluate).not.toHaveBeenCalledWith(api);
    });

    it('a filter whose solution fails to load leaves no filter open', async () => {
        fs.writeFileSync(slnx, '<Solution><Folder Name="Broken" /></Solution>');

        await SolutionService.openSolution(filter);

        expect(UnloadedProjects.activeFilter(slnx)).toBeUndefined();
        expect(UnloadedProjects.list(slnx)).toEqual([]);
    });

    it('opening the solution itself afterwards closes the filter', async () => {
        await SolutionService.openSolution(filter);
        await SolutionService.openSolution(slnx);

        expect(UnloadedProjects.activeFilter(slnx)).toBeUndefined();
        expect(UnloadedProjects.list(slnx)).toEqual([]);
        expect(remembered).toEqual([filter, slnx]);
    });

    it('Show/Hide Unloaded Projects goes back to the default when another solution or filter opens, not when the same one is reopened', async () => {
        await SolutionService.openSolution(filter);
        UnloadedVisibility.set(true);
        await SolutionService.openSolution(filter);
        expect(UnloadedVisibility.get()).toBe(true);

        await SolutionService.openSolution(slnx);
        expect(UnloadedVisibility.get()).toBeUndefined();

        UnloadedVisibility.set(false);
        await SolutionService.openSolution(filter);
        expect(UnloadedVisibility.get()).toBeUndefined();
    });

    it('on Windows the same filter in another case keeps Show/Hide Unloaded Projects', async () => {
        const platform = process.platform;
        const sameInOtherCase = path.join(dir, 'web.slnf');
        fs.copyFileSync(filter, sameInOtherCase);
        try {
            Object.defineProperty(process, 'platform', { value: 'win32' });
            await SolutionService.openSolution(filter);
            UnloadedVisibility.set(true);
            await SolutionService.openSolution(sameInOtherCase);
            expect(UnloadedVisibility.get()).toBe(true);
        } finally {
            Object.defineProperty(process, 'platform', { value: platform });
        }
    });

    it('tells the listeners of unloaded projects (the C# language server) once the solution is active, also when the filter closes', async () => {
        const seen: (string | undefined)[] = [];
        const listening = UnloadedProjects.onDidChange(() => seen.push(SolutionService.getActiveSolution()?.solutionPath));

        await SolutionService.openSolution(filter);
        expect(seen).toEqual([slnx]);

        await SolutionService.openSolution(slnx);
        listening.dispose();
        expect(seen).toEqual([slnx, slnx]);
    });

    it('does not offer the .slnx conversion for a filter (converting its solution would break the filter)', async () => {
        await SolutionService.openSolution(filter);
        expect(offerSlnxMigration).not.toHaveBeenCalled();

        await SolutionService.openSolution(slnx);
        expect(offerSlnxMigration).toHaveBeenCalledTimes(1);
    });

    it('a filter whose solution does not load names the filter and the solution', async () => {
        fs.writeFileSync(slnx, '<Solution><Folder Name="Broken" /></Solution>');

        expect(await SolutionService.openSolution(filter)).toBeNull();

        expect(ui.errors).toHaveLength(1);
        expect(ui.errors[0]).toMatch(/^Could not load Web\.slnf \(App\.slnx\): /);
    });

    it('a broken filter loads nothing and says which file', async () => {
        fs.writeFileSync(filter, '{');

        expect(await SolutionService.openSolution(filter)).toBeNull();

        expect(ui.errors).toHaveLength(1);
        expect(ui.errors[0]).toMatch(/^Could not load Web\.slnf: /);
        expect(SolutionService.getActiveSolution()).toBeUndefined();
        expect(remembered).toEqual([]);
    });

    it('a remembered filter that no longer opens: the folder\'s solution opens instead, and the filter is not remembered', async () => {
        const vscode = (await import('vscode')) as any;
        fs.writeFileSync(filter, '{');
        const state = new Memento();
        await state.update('shinobi.solution.selected', filter);
        SolutionDiscovery.initialize(state as never);
        vscode.workspace.workspaceFolders = [{ uri: { fsPath: dir } }];
        try {
            const solution = await SolutionService.discoverAndInitializeSolution();
            expect(solution?.solutionPath).toBe(slnx);
            expect(state.get('shinobi.solution.selected')).toBeUndefined();
        } finally {
            vscode.workspace.workspaceFolders = undefined;
            SolutionDiscovery.initialize(new Memento() as never);
        }
    });

    it('a tree refresh while a filter is opening (no active solution yet) does not reopen the remembered one', async () => {
        const vscode = (await import('vscode')) as any;
        const shop = path.join(dir, 'Shop.slnf');
        fs.writeFileSync(shop, JSON.stringify({ solution: { path: 'App.slnx', projects: ['Api\\Api.csproj'] } }, null, 2));
        const state = new Memento();
        await state.update('shinobi.solution.selected', shop);
        SolutionDiscovery.initialize(state as never);
        vscode.workspace.workspaceFolders = [{ uri: { fsPath: dir } }];
        try {
            await SolutionService.openSolution(shop);
            // Save As Solution Filter opens the new filter; the Show/Hide reset refreshes the tree meanwhile, which finds no active solution
            const opening = SolutionService.openSolution(filter);
            const discovered = SolutionService.discoverAndInitializeSolution();
            await Promise.all([opening, discovered]);

            expect(UnloadedProjects.activeFilter(slnx)?.filterPath).toBe(filter);
            expect(UnloadedProjects.list(slnx)).toEqual([api]);
            expect(SolutionService.getActiveSolution()).toBe(await opening);
        } finally {
            vscode.workspace.workspaceFolders = undefined;
            SolutionDiscovery.initialize(new Memento() as never);
        }
    });
});
