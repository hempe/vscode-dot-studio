// Unloaded projects are not evaluated by MSBuild until they are reloaded
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const watchers: Array<{ pattern: any; change: Array<() => unknown> }> = [];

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
            createFileSystemWatcher: (pattern: any) => {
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

import { waitFor } from '@testing-library/react';
import { Solution } from '../../../core/Solution';
import { UnloadedProjects } from '../../../services/solution/unloadedProjects';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

describe('Solution with unloaded projects', () => {
    let dir: string;
    let file: string;
    let solution: Solution | undefined;
    let evaluate: MockInstance;

    beforeEach(() => {
        watchers.length = 0;
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-unloaded-')));
        file = path.join(dir, 'App.slnx');
        fs.mkdirSync(path.join(dir, 'Api'));
        fs.writeFileSync(path.join(dir, 'Api', 'Api.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(file, '<Solution>\n  <Project Path="Api/Api.csproj" />\n</Solution>\n');
        const values = new Map<string, unknown>();
        UnloadedProjects.initialize({ get: (key: string) => values.get(key), update: async (key: string, value: unknown) => { values.set(key, value); } } as never);
        // No MSBuild in the unit tests
        evaluate = vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    });

    afterEach(() => {
        solution?.dispose();
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });


    it('does not evaluate an unloaded project, and evaluates it when it is reloaded', async () => {
        const api = path.join(dir, 'Api', 'Api.csproj');
        await UnloadedProjects.setUnloadedMany(file, [api], true);
        solution = new Solution(file);
        await solution.ready;
        await new Promise(resolve => setTimeout(resolve, 20)); // deliberate: checks that nothing is evaluated
        expect(evaluate).not.toHaveBeenCalled();

        await UnloadedProjects.setUnloadedMany(file, [api], false);
        await waitFor(() => expect(evaluate).toHaveBeenCalledWith(api));
    });

    // #140: Reload Project returned the cached item list, so a tree that had missed changes made outside (events a burst lost) stayed as
    // it was; Visual Studio's Reload reads the project again
    it('Reload Project asks MSBuild again for the reloaded project and reads its open folders again, not for the others', async () => {
        const api = path.join(dir, 'Api', 'Api.csproj');
        const web = path.join(dir, 'Web', 'Web.csproj');
        fs.mkdirSync(path.join(dir, 'Web'));
        fs.writeFileSync(web, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(file, '<Solution>\n  <Project Path="Api/Api.csproj" />\n  <Project Path="Web/Web.csproj" />\n</Solution>\n');
        solution = new Solution(file);
        await solution.ready;
        await UnloadedProjects.setUnloadedMany(file, [api], true);
        const project = solution.projects.get(api)!;
        const reload = vi.spyOn(project, 'reloadFileTree');
        const invalidate = vi.spyOn(ProjectItemsService.instance, 'invalidate');

        await UnloadedProjects.setUnloadedMany(file, [api], false);
        await waitFor(() => expect(reload).toHaveBeenCalled());
        expect(invalidate).toHaveBeenCalledWith(api);
        expect(invalidate).not.toHaveBeenCalledWith(web);
    });

    it('evaluates a loaded project', async () => {
        solution = new Solution(file);
        await solution.ready;
        await waitFor(() => expect(evaluate).toHaveBeenCalledWith(path.join(dir, 'Api', 'Api.csproj')));
    });

    const changeSolutionFile = async (content: string) => {
        fs.writeFileSync(file, content);
        for (const handler of watchers.find(entry => watchesFile(entry.pattern, file))!.change) {
            await handler();
        }
    };

    it('a project added while a filter is open stays loaded when the filter is opened again', async () => {
        const api = path.join(dir, 'Api', 'Api.csproj');
        const web = path.join(dir, 'Web', 'Web.csproj');
        const filter = path.join(dir, 'Api.slnf');
        UnloadedProjects.prepareFilter(file, filter, [api], 'h1');
        solution = new Solution(file);
        await solution.ready;
        UnloadedProjects.completeFilter(file, [...solution.projects.keys()]);

        fs.mkdirSync(path.join(dir, 'Web'));
        fs.writeFileSync(web, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        await changeSolutionFile('<Solution>\n  <Project Path="Api/Api.csproj" />\n  <Project Path="Web/Web.csproj" />\n</Solution>\n');
        await waitFor(() => expect(solution!.getDotNetProjects().map(project => project.name)).toContain('Web'));
        expect(UnloadedProjects.isUnloaded(file, web)).toBe(false);

        solution.dispose();
        solution = undefined;
        UnloadedProjects.closeFilter(file);
        UnloadedProjects.openFilter(file, filter, [api], [api, web], 'h1');
        expect(UnloadedProjects.list(file)).toEqual([]);
        UnloadedProjects.closeFilter(file);
    });

    it('forgets an unloaded project that left the solution', async () => {
        const api = path.join(dir, 'Api', 'Api.csproj');
        fs.mkdirSync(path.join(dir, 'Web'));
        fs.writeFileSync(path.join(dir, 'Web', 'Web.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(file, '<Solution>\n  <Project Path="Api/Api.csproj" />\n  <Project Path="Web/Web.csproj" />\n</Solution>\n');
        await UnloadedProjects.setUnloadedMany(file, [api], true);
        solution = new Solution(file);
        await solution.ready;

        // Web stays: a file without any project is taken a moment later (a half-written file looks like that, #32)
        await changeSolutionFile('<Solution>\n  <Project Path="Web/Web.csproj" />\n</Solution>\n');

        await waitFor(() => expect(UnloadedProjects.list(file)).toEqual([]));
    });
});

/** Whether a watcher's pattern is the solution file: a RelativePattern on its folder and its name */
function watchesFile(pattern: unknown, file: string): boolean {
    const relative = pattern as { base?: { fsPath?: string }; pattern?: string };
    return pattern === file || (!!relative.base?.fsPath && !!relative.pattern && path.join(relative.base.fsPath, relative.pattern) === file);
}
