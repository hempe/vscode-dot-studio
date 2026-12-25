// The tree follows the active solution configuration: switching it (or its mapping) evaluates the projects again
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
import { BuildConfiguration } from '../../../services/build/buildConfiguration';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

describe('Solution and the active configuration', () => {
    let dir: string;
    let file: string;
    let api: string;
    let solution: Solution | undefined;
    let evaluate: MockInstance;

    beforeEach(() => {
        watchers.length = 0;
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-configuration-')));
        file = path.join(dir, 'App.slnx');
        api = path.join(dir, 'Api', 'Api.csproj');
        fs.mkdirSync(path.join(dir, 'Api'));
        fs.writeFileSync(api, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        fs.writeFileSync(file, '<Solution>\n  <Project Path="Api/Api.csproj" />\n</Solution>\n');
        const values = new Map<string, unknown>();
        BuildConfiguration.initialize({ get: (key: string) => values.get(key), update: async (key: string, value: unknown) => { values.set(key, value); } } as never);
        BuildConfiguration.setAvailable(['Debug', 'Release']);
        // No MSBuild in the unit tests
        evaluate = vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    });

    afterEach(() => {
        solution?.dispose();
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    // The projects' first evaluation is through
    const loaded = () => waitFor(() => expect(evaluate).toHaveBeenCalledWith(api));

    it('evaluates the projects again when the configuration changes', async () => {
        solution = new Solution(file);
        await solution.ready;
        await loaded();
        evaluate.mockClear();

        await BuildConfiguration.set('Release');
        await waitFor(() => expect(evaluate).toHaveBeenCalledWith(api));
    });

    it('evaluates the projects again when the solution file changes their mapping (Configuration Manager mapped them anew)', async () => {
        solution = new Solution(file);
        await solution.ready;
        await loaded();
        evaluate.mockClear();

        fs.writeFileSync(file, '<Solution>\n  <Project Path="Api/Api.csproj">\n    <BuildType Solution="Debug|*" Project="Release" />\n  </Project>\n</Solution>\n');
        for (const handler of watchers.find(entry => watchesFile(entry.pattern, file))!.change) {
            await handler();
        }
        await waitFor(() => expect(evaluate).toHaveBeenCalledWith(api));
    });

    it('stops following the configuration when disposed', async () => {
        solution = new Solution(file);
        await solution.ready;
        await loaded();
        solution.dispose();
        solution = undefined;
        evaluate.mockClear();

        await BuildConfiguration.set('Release');
        await new Promise(resolve => setTimeout(resolve, 20)); // deliberate: checks that nothing is evaluated
        expect(evaluate).not.toHaveBeenCalled();
    });
});

/** Whether a watcher's pattern is the solution file: a RelativePattern on its folder and its name */
function watchesFile(pattern: unknown, file: string): boolean {
    const relative = pattern as { base?: { fsPath?: string }; pattern?: string };
    return pattern === file || (!!relative.base?.fsPath && !!relative.pattern && path.join(relative.base.fsPath, relative.pattern) === file);
}
