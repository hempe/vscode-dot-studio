// A reload of the solution file shows the projects' items in the active configuration again only when the configurations or
// their project mappings changed: every other edit (Add Solution Folder, a project added) re-read every project's open folders (#37)
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const watchers: Array<{ pattern: unknown; change: Array<() => unknown> }> = [];

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return disposable; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
    }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: (pattern: unknown) => {
                const entry = { pattern, change: [] as Array<() => unknown> };
                watchers.push(entry);
                return {
                    onDidChange: (handler: () => unknown, thisArg?: unknown) => { entry.change.push(handler.bind(thisArg)); return disposable; },
                    onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { },
                };
            },
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../core/Solution';
import { Project } from '../../../core/Project';
import { UnloadedProjects } from '../../../services/solution/unloadedProjects';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const PLAIN = '<Solution>\n  <Project Path="Api/Api.csproj" />\n</Solution>\n';
const WITH_FOLDER = '<Solution>\n  <Folder Name="/tools/" />\n  <Project Path="Api/Api.csproj" />\n</Solution>\n';
const MAPPED = '<Solution>\n  <Folder Name="/tools/" />\n  <Project Path="Api/Api.csproj">\n    <BuildType Solution="Debug|*" Project="Release" />\n  </Project>\n</Solution>\n';

describe('Solution reload and the active configuration', () => {
    let dir: string;
    let file: string;
    let solution: Solution | undefined;
    let shown: MockInstance;

    beforeEach(() => {
        watchers.length = 0;
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-reloadcfg-')));
        file = path.join(dir, 'App.slnx');
        fs.mkdirSync(path.join(dir, 'Api'));
        fs.writeFileSync(path.join(dir, 'Api', 'Api.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(file, PLAIN);
        const values = new Map<string, unknown>();
        UnloadedProjects.initialize({ get: (key: string) => values.get(key), update: async (key: string, value: unknown) => { values.set(key, value); } } as never);
        // No MSBuild in the unit tests
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        shown = vi.spyOn(Project.prototype, 'showConfiguration').mockResolvedValue(undefined as never);
    });

    afterEach(() => {
        solution?.dispose();
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const solutionWatcher = () => watchers.find(entry => JSON.stringify(entry.pattern).includes('App.slnx'))!;
    const changeTo = async (text: string) => {
        fs.writeFileSync(file, text);
        await Promise.all(solutionWatcher().change.map(handler => handler()));
    };

    it('does not show the configuration again when a reload leaves the configurations and mappings as they were', async () => {
        solution = new Solution(file);
        await solution.ready;
        shown.mockClear();

        await changeTo(WITH_FOLDER);

        expect(solution.solutionFile?.projects.map(project => project.name)).toContain('tools');
        expect(shown).not.toHaveBeenCalled();
    });

    it('shows the configuration again when a project mapping changed', async () => {
        solution = new Solution(file);
        await solution.ready;
        await changeTo(WITH_FOLDER);
        shown.mockClear();

        await changeTo(MAPPED);

        expect(shown).toHaveBeenCalled();
    });

    it('shows the configuration when Configuration Manager mapped a project (its edit parses the file before the watcher reloads it)', async () => {
        solution = new Solution(file);
        await solution.ready;
        await changeTo(WITH_FOLDER);
        shown.mockClear();

        // Configuration Manager's save: editSolutionText writes and re-parses at once, then the watcher sees the write
        await solution.editSolutionText(() => MAPPED);
        await Promise.all(solutionWatcher().change.map(handler => handler()));

        expect(shown).toHaveBeenCalled();
    });
});
