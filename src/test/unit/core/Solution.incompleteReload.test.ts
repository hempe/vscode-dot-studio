// Issue #32: a solution file replaced on disk (git checkout, an editor's safe write) can be read while it is empty or half
// written. Such a read must not take the projects away nor save an empty list of unloaded projects (or an open filter's
// session); the next complete read (a later event, or one retry a moment later) applies.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Handler = () => unknown;
const watchers: Array<{ pattern: unknown; create: Handler[]; change: Handler[]; remove: Handler[] }> = [];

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
                const entry = { pattern, create: [] as Handler[], change: [] as Handler[], remove: [] as Handler[] };
                watchers.push(entry);
                const on = (list: Handler[]) => (handler: Handler, thisArg?: unknown) => { list.push(handler.bind(thisArg)); return disposable; };
                return { onDidCreate: on(entry.create), onDidChange: on(entry.change), onDidDelete: on(entry.remove), dispose: () => { } };
            },
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: vi.fn(async () => undefined) },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

import * as vscode from 'vscode';
import { INCOMPLETE_RETRY_MS, Solution } from '../../../core/Solution';
import { UnloadedProjects } from '../../../services/solution/unloadedProjects';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';

const SLN_HEADER = '\nMicrosoft Visual Studio Solution File, Format Version 12.00\n# Visual Studio Version 17\n';
const slnProject = (name: string, guid: string) =>
    `Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "${name}", "${name}\\${name}.csproj", "{${guid}}"\nEndProject\n`;
const SLN_TWO = SLN_HEADER + slnProject('Api', '11111111-1111-1111-1111-111111111111')
    + slnProject('Web', '22222222-2222-2222-2222-222222222222') + 'Global\nEndGlobal\n';
const SLN_NONE = SLN_HEADER + 'Global\nEndGlobal\n';
const SLNX_TWO = '<Solution>\n  <Project Path="Api/Api.csproj" />\n  <Project Path="Web/Web.csproj" />\n</Solution>\n';

describe.each([
    ['.sln', SLN_TWO, ['', '\nMicrosoft Visual'], SLN_NONE],
    ['.slnx', SLNX_TWO, ['', '<Solution>\n  <Project Pa'], '<Solution />\n'],
])('a %s file read while it is written', (extension, complete, incompleteTexts, noProjects) => {
    let dir: string;
    let file: string;
    let api: string;
    let solution: Solution;

    const watcher = () => watchers.find(entry => watchesFile(entry.pattern, file))!;
    const fire = async (list: Handler[]) => { await Promise.all(list.map(handler => handler())); };
    const projects = () => solution.getDotNetProjects().map(project => project.name).sort();
    const nextChange = () => new Promise<void>(resolve => solution.onDidChange(() => resolve()));
    /** Lets a retry started by a fake timer finish its real I/O */
    const settle = async () => { vi.useRealTimers(); await new Promise(resolve => setTimeout(resolve, 50)); }; // deliberate: before a check that the retry changed nothing (no event to wait for)

    beforeEach(async () => {
        watchers.length = 0;
        (vscode.window.showWarningMessage as Mock).mockClear();
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-incomplete-')));
        file = path.join(dir, 'App' + extension);
        for (const name of ['Api', 'Web']) {
            fs.mkdirSync(path.join(dir, name));
            fs.writeFileSync(path.join(dir, name, `${name}.csproj`), '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        }
        api = path.join(dir, 'Api', 'Api.csproj');
        fs.writeFileSync(file, complete);
        const values = new Map<string, unknown>();
        UnloadedProjects.initialize({ get: (key: string) => values.get(key), update: async (key: string, value: unknown) => { values.set(key, value); } } as never);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        await UnloadedProjects.setUnloadedMany(file, [api], true);
        solution = new Solution(file);
        await solution.ready;
        vi.useFakeTimers({ toNotFake: ['setImmediate', 'nextTick'] });
    });

    afterEach(() => {
        vi.useRealTimers();
        solution.dispose();
        vi.restoreAllMocks();
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('starts with both projects, Api unloaded', () => {
        expect(projects()).toEqual(['Api', 'Web']);
        expect(UnloadedProjects.isUnloaded(file, api)).toBe(true);
    });

    it.each(incompleteTexts.map(text => [JSON.stringify(text), text]))('keeps the projects and the unloaded list when it reads %s', async (_name, text) => {
        fs.writeFileSync(file, text);
        await fire(watcher().change);

        expect(projects()).toEqual(['Api', 'Web']);
        expect(UnloadedProjects.isUnloaded(file, api)).toBe(true);
        expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();

        // The write ends: its own event reloads the complete file
        fs.writeFileSync(file, complete);
        await fire(watcher().change);
        expect(projects()).toEqual(['Api', 'Web']);
        expect(UnloadedProjects.isUnloaded(file, api)).toBe(true);
    });

    it('reads the file again a moment later when no further event comes', async () => {
        fs.writeFileSync(file, '');
        await fire(watcher().change);
        fs.writeFileSync(file, complete);

        const reloaded = nextChange();
        vi.advanceTimersByTime(INCOMPLETE_RETRY_MS);
        await reloaded;

        expect(projects()).toEqual(['Api', 'Web']);
        expect(UnloadedProjects.isUnloaded(file, api)).toBe(true);
    });

    it('keeps the projects and the unloaded list when the file stays empty', async () => {
        fs.writeFileSync(file, '');
        await fire(watcher().change);
        vi.advanceTimersByTime(INCOMPLETE_RETRY_MS);
        await settle();

        expect(projects()).toEqual(['Api', 'Web']);
        expect(UnloadedProjects.isUnloaded(file, api)).toBe(true);
    });

    it('takes a complete file without projects after the retry (every project removed)', async () => {
        fs.writeFileSync(file, noProjects);
        await fire(watcher().change);
        expect(projects()).toEqual(['Api', 'Web']);

        const reloaded = nextChange();
        vi.advanceTimersByTime(INCOMPLETE_RETRY_MS);
        await reloaded;

        expect(projects()).toEqual([]);
    });
});

/** Whether a watcher's pattern is the solution file: a RelativePattern on its folder and its name */
function watchesFile(pattern: unknown, file: string): boolean {
    const relative = pattern as { base?: { fsPath?: string }; pattern?: string };
    return pattern === file || (!!relative.base?.fsPath && !!relative.pattern && path.join(relative.base.fsPath, relative.pattern) === file);
}
