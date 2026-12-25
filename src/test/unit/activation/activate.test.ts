// activate() with a fake VS Code: the wiring that only the real editor used to show (architecture findings 8, 10, 12; plan step 7).
// Every command of package.json is registered once, everything registered is released with the extension, the Solution Explorer
// shows without taking the focus at start (bbdf3c38), F5 checks the HTTPS development certificate (#50).
import { afterEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** What activate() registered, in order */
interface Registration { kind: string; id: string; target?: unknown; disposed: boolean; token: { dispose(): void } }
const mockRegistrations: Registration[] = [];
const mockExecuted: { command: string; args: unknown[] }[] = [];
const mockConfiguration: Record<string, unknown> = {};

vi.mock('vscode', () => {
    let next = 0;
    /** A stand-in for any part of the API the test does not look at: callable, constructible, every property another stand-in */
    const stand = (): any => new Proxy(function () { /* stand-in */ }, {
        get: (_target, key) => {
            if (key === 'then') {
                return undefined;
            }
            if (key === Symbol.iterator) {
                return function* () { /* empty */ };
            }
            if (key === Symbol.toPrimitive) {
                return () => '';
            }
            return stand();
        },
        apply: () => stand(),
        construct: () => stand(),
    });
    const token = (kind: string, id: string, target?: unknown) => {
        const registration: any = { kind, id, target, disposed: false };
        registration.token = { dispose: () => { registration.disposed = true; }, id: `${kind}:${id}:${next++}` };
        mockRegistrations.push(registration);
        return registration.token;
    };
    class EventEmitter<T> {
        private listeners: ((value: T) => void)[] = [];
        event = (listener: (value: T) => void) => {
            this.listeners.push(listener);
            return { dispose: () => { this.listeners = this.listeners.filter(entry => entry !== listener); } };
        };
        fire(value: T) { this.listeners.forEach(listener => listener(value)); }
        dispose() { this.listeners = []; }
    }
    class Disposable {
        static from(...items: { dispose(): void }[]) { return new Disposable(() => items.forEach(item => item.dispose())); }
        constructor(private readonly callOnDispose: () => void) { }
        dispose() { this.callOnDispose(); }
    }
    /** An object with the given members; any other member is a stand-in */
    /** An object with the given members; an event not listed records its listener, any other member is a stand-in */
    const partial = <T extends object>(members: T, name = ''): T => new Proxy(members, {
        get: (target, key) => key in target ? (target as any)[key]
            : key === 'then' ? undefined
                : typeof key === 'string' && /^on(Did|Will)/.test(key) ? event(`${name}.${key}`)
                    : stand(),
    });
    // As VS Code's events: the listener's disposable also goes into `disposables` when one is given
    const event = (kind: string) => (listener: unknown, _thisArgs?: unknown, disposables?: { dispose(): void }[]) => {
        const registration = token(kind, '', listener);
        disposables?.push(registration);
        return registration;
    };
    const uri = (fsPath: string) => ({ fsPath, path: fsPath, scheme: 'file', toString: () => `file://${fsPath}` });
    const watcher = (glob: string) => Object.assign(token('watcher', glob), {
        onDidCreate: event(`watcher.onDidCreate ${glob}`),
        onDidChange: event(`watcher.onDidChange ${glob}`),
        onDidDelete: event(`watcher.onDidDelete ${glob}`),
    });
    const api = {
        EventEmitter,
        Disposable,
        Uri: { file: uri, parse: (value: string) => uri(value), joinPath: (base: { fsPath: string }, ...parts: string[]) => uri(path.join(base.fsPath, ...parts)) },
        LogLevel: { Off: 0, Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5 },
        env: { language: 'en', appName: 'Visual Studio Code', uriScheme: 'vscode' },
        commands: partial({
            registerCommand: (id: string, handler: unknown) => token('command', id, handler),
            executeCommand: async (command: string, ...args: unknown[]) => { mockExecuted.push({ command, args }); return undefined; },
            getCommands: async () => [],
        }, 'commands'),
        window: partial({
            createOutputChannel: () => partial({ logLevel: 0, dispose: () => undefined, onDidChangeLogLevel: event('outputChannel.onDidChangeLogLevel') }),
            registerWebviewViewProvider: (id: string, provider: unknown) => token('webviewView', id, provider),
            registerCustomEditorProvider: (id: string, provider: unknown) => token('customEditor', id, provider),
            registerTreeDataProvider: (id: string, provider: unknown) => token('treeData', id, provider),
            createTreeView: (id: string) => partial(Object.assign(token('treeView', id), { onDidChangeVisibility: event('treeView.onDidChangeVisibility'), visible: false })),
            onDidChangeActiveTextEditor: event('window.onDidChangeActiveTextEditor'),
            onDidChangeActiveColorTheme: event('window.onDidChangeActiveColorTheme'),
            onDidChangeVisibleTextEditors: event('window.onDidChangeVisibleTextEditors'),
            onDidChangeTextEditorSelection: event('window.onDidChangeTextEditorSelection'),
            activeTextEditor: undefined,
            visibleTextEditors: [],
            tabGroups: { all: [], onDidChangeTabs: event('tabGroups.onDidChangeTabs') },
            createStatusBarItem: (id?: unknown) => partial(Object.assign(token('statusBarItem', typeof id === 'string' ? id : ''), { show: () => undefined, hide: () => undefined })),
            showInformationMessage: async () => undefined,
            showWarningMessage: async () => undefined,
            showErrorMessage: async () => undefined,
        }, 'window'),
        workspace: partial({
            workspaceFolders: undefined,
            textDocuments: [],
            getConfiguration: (section?: string) => ({
                get: (key: string, fallback?: unknown) => mockConfiguration[section ? `${section}.${key}` : key] ?? fallback,
                inspect: () => undefined,
                has: () => false,
                update: async () => undefined,
            }),
            createFileSystemWatcher: (glob: unknown) => watcher(typeof glob === 'string' ? glob : String((glob as { pattern?: string }).pattern)),
            onDidChangeConfiguration: event('workspace.onDidChangeConfiguration'),
            onDidOpenTextDocument: event('workspace.onDidOpenTextDocument'),
            onDidCloseTextDocument: event('workspace.onDidCloseTextDocument'),
            onDidChangeTextDocument: event('workspace.onDidChangeTextDocument'),
            onDidSaveTextDocument: event('workspace.onDidSaveTextDocument'),
            onDidChangeWorkspaceFolders: event('workspace.onDidChangeWorkspaceFolders'),
            onDidRenameFiles: event('workspace.onDidRenameFiles'),
            onWillRenameFiles: event('workspace.onWillRenameFiles'),
            onDidCreateFiles: event('workspace.onDidCreateFiles'),
            onDidDeleteFiles: event('workspace.onDidDeleteFiles'),
            onDidGrantWorkspaceTrust: event('workspace.onDidGrantWorkspaceTrust'),
            isTrusted: true,
            fs: stand(),
        }, 'workspace'),
        languages: partial({
            registerCodeActionsProvider: (selector: unknown, provider: unknown) => token('codeActions', JSON.stringify(selector), provider),
            registerCompletionItemProvider: (selector: unknown, provider: unknown) => token('completion', JSON.stringify(selector), provider),
            registerHoverProvider: (selector: unknown, provider: unknown) => token('hover', JSON.stringify(selector), provider),
            registerCodeLensProvider: (selector: unknown, provider: unknown) => token('codeLens', JSON.stringify(selector), provider),
            registerInlineValuesProvider: (selector: unknown, provider: unknown) => token('inlineValues', JSON.stringify(selector), provider),
            createDiagnosticCollection: (name: string) => partial(token('diagnostics', name)),
            onDidChangeDiagnostics: event('languages.onDidChangeDiagnostics'),
            getDiagnostics: () => [],
        }, 'languages'),
        debug: partial({
            registerDebugConfigurationProvider: (type: string, provider: unknown) => token('debugConfiguration', type, provider),
            registerDebugAdapterDescriptorFactory: (type: string, factory: unknown) => token('debugAdapter', type, factory),
            registerDebugAdapterTrackerFactory: (type: string, factory: unknown) => token('debugTracker', type, factory),
            onDidStartDebugSession: event('debug.onDidStartDebugSession'),
            onDidTerminateDebugSession: event('debug.onDidTerminateDebugSession'),
            onDidChangeActiveDebugSession: event('debug.onDidChangeActiveDebugSession'),
            onDidReceiveDebugSessionCustomEvent: event('debug.onDidReceiveDebugSessionCustomEvent'),
            onDidChangeBreakpoints: event('debug.onDidChangeBreakpoints'),
            activeDebugSession: undefined,
        }, 'debug'),
        tasks: partial({
            registerTaskProvider: (type: string, provider: unknown) => token('taskProvider', type, provider),
            onDidEndTaskProcess: event('tasks.onDidEndTaskProcess'),
            onDidStartTaskProcess: event('tasks.onDidStartTaskProcess'),
            onDidEndTask: event('tasks.onDidEndTask'),
        }, 'tasks'),
        extensions: partial({
            getExtension: () => undefined,
            all: [],
            onDidChange: event('extensions.onDidChange'),
        }, 'extensions'),
    };
    // Every member is there (Vitest's mock refuses a name the factory does not have), but `then`: Vitest awaits the factory's result
    return new Proxy(api, {
        has: (target, key) => key !== 'then' || key in target,
        get: (target, key) => key in target ? (target as any)[key] : key === 'then' ? undefined : stand(),
    });
});

import { activate } from '../../../extension';
import { SolutionWebviewProvider } from '../../../webview/providers/SolutionWebviewProvider';
import { DevCertDebugConfigurationProvider } from '../../../services/debug/devCert/devCertCheck';
import { featureContext } from '../../../features/loaders';
import { projectContributors } from '../../../core/projectContributors';
import { treeNodeContributors } from '../../../activation/contributions/treeNodes';
import { SolutionService } from '../../../services/solution/solutionService';
import { FrameworkChoice } from '../../../services/project/frameworkChoice';
import * as vscode from 'vscode';
import { waitFor } from '@testing-library/react';

const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../package.json'), 'utf8'));
const manifestCommands: string[] = packageJson.contributes.commands.map((entry: { command: string }) => entry.command);

/** A Memento kept in memory */
function memento(values: Record<string, unknown> = {}) {
    return {
        get: (key: string, fallback?: unknown) => key in values ? values[key] : fallback,
        update: async (key: string, value: unknown) => { values[key] = value; },
        keys: () => Object.keys(values),
        setKeysForSync: () => undefined,
    };
}

let storage: string;
let subscriptions: { dispose(): void }[];

function activateOnce(globalState: Record<string, unknown> = {}) {
    storage = fs.mkdtempSync(path.join(os.tmpdir(), 'activate-'));
    subscriptions = [];
    mockRegistrations.length = 0;
    mockExecuted.length = 0;
    const extensionUri = { fsPath: path.join(__dirname, '../../../..'), path: path.join(__dirname, '../../../..'), scheme: 'file' };
    activate({
        subscriptions,
        extensionUri,
        extensionPath: extensionUri.fsPath,
        workspaceState: memento(),
        globalState: memento(globalState),
        secrets: { get: async () => undefined, store: async () => undefined, delete: async () => undefined, onDidChange: () => ({ dispose: () => undefined }) },
        globalStorageUri: { fsPath: path.join(storage, 'global'), path: path.join(storage, 'global'), scheme: 'file' },
        storageUri: { fsPath: path.join(storage, 'workspace'), path: path.join(storage, 'workspace'), scheme: 'file' },
        logUri: { fsPath: path.join(storage, 'log'), path: path.join(storage, 'log'), scheme: 'file' },
        extension: { packageJSON: packageJson, id: 'shinobi.dotnet-studio' },
        extensionMode: 3,
        environmentVariableCollection: {},
    } as never);
}

const registered = (kind: string) => mockRegistrations.filter(registration => registration.kind === kind);

afterEach(() => {
    subscriptions.forEach(subscription => { try { subscription.dispose(); } catch { /* disposed in a test */ } });
    fs.rmSync(storage, { recursive: true, force: true });
});

describe('activate', () => {
    it('registers every command of package.json, each once', () => {
        activateOnce();
        const commands = registered('command').map(registration => registration.id);
        const counts = new Map<string, number>();
        commands.forEach(command => counts.set(command, (counts.get(command) ?? 0) + 1));
        expect([...counts].filter(([, count]) => count > 1).map(([command]) => command)).toEqual([]);
        expect(manifestCommands.filter(command => !counts.has(command))).toEqual([]);
    });

    it('registers no command that package.json lacks, except the internal ones the extension calls itself', () => {
        activateOnce();
        const unlisted = registered('command').map(registration => registration.id)
            .filter(command => !manifestCommands.includes(command) && !command.startsWith('shinobi.internal.'));
        expect(unlisted).toEqual([]);
    });

    it('releases everything it registered with the extension (context.subscriptions)', () => {
        activateOnce();
        const registeredAtActivation = [...mockRegistrations];
        subscriptions.splice(0).forEach(subscription => subscription.dispose());
        const notReleased = registeredAtActivation.filter(registration => !registration.disposed);
        expect(notReleased.map(registration => `${registration.kind} ${registration.id}`.trim())).toEqual([]);
    });

    it('registers the Solution Explorer and the Error List views', () => {
        activateOnce();
        expect(registered('webviewView').map(registration => registration.id)).toEqual(expect.arrayContaining([SolutionWebviewProvider.viewType, 'shinobi.errorList']));
    });

    // bbdf3c38: the Solution Explorer did not show at start any more; with its location unchanged it is shown without taking the focus (#67)
    it('shows the Solution Explorer at start without taking the focus when its location is the one applied last', () => {
        activateOnce({ 'shinobi.solutionExplorer.appliedLocation': 'sidebar', 'shinobi.solutionExplorer.appliedViews': `${SolutionWebviewProvider.viewType},shinobi.endpoints` });
        expect(mockExecuted).toContainEqual({ command: `${SolutionWebviewProvider.viewType}.focus`, args: [{ preserveFocus: true }] });
    });

    // Finding 11: a feature loaded on first use gets the context from its loader; without it the load fails
    it('hands the extension context to the features loaded on first use', () => {
        activateOnce();
        expect(featureContext()?.extensionUri).toBeDefined();
    });

    // The startup wiring (activation/startup.ts): Visual Studio's start button in the status bar, and every source of a stale Startup
    // configuration listened to (the solution configuration, the startup choice, unloaded projects, extensions, settings)
    it('registers the startup project\'s status bar item', () => {
        activateOnce();
        expect(registered('statusBarItem').map(registration => registration.id)).toContain('shinobi.startupProject');
    });

    // The NuGet wiring (activation/nuget.ts): the NuGet Package Manager opens as a custom editor; its code loads with the first one
    it('registers the NuGet Package Manager\'s editor and the opening of project files (NuGet in project files)', () => {
        activateOnce();
        expect(registered('customEditor').map(registration => registration.id)).toEqual(expect.arrayContaining(['shinobi.nugetPackageManager', 'shinobi.resxEditor', 'shinobi.editorConfigEditor']));
        expect(registered('workspace.onDidOpenTextDocument').length).toBeGreaterThanOrEqual(1);
    });

    // Plan step 8: the tree shows the features' nodes (test projects, Aspire, Connected Services, packages) only when they are registered
    it('registers the features\' tree nodes, and takes them out again with the extension', () => {
        activateOnce();
        expect(projectContributors()).toEqual(Object.values(treeNodeContributors));
        subscriptions.splice(0).forEach(subscription => subscription.dispose());
        expect(projectContributors()).toEqual([]);
    });

    // #50: F5 runs the launch configuration directly; the HTTPS development certificate is checked when the configuration is resolved
    it('checks the development certificate when a .NET launch configuration is resolved (F5)', () => {
        activateOnce();
        expect(registered('debugConfiguration').filter(registration => registration.id === 'coreclr')
            .some(registration => registration.target instanceof DevCertDebugConfigurationProvider)).toBe(true);
    });

    // Select Framework: the open C# files of the projects that target the picked framework switch to it, the open Dependencies rows
    // follow at once (#53), and Auto switches no file back to the startup project's framework (#51)
    describe('Select Framework', () => {
        const solutionPath = path.join(os.tmpdir(), 'App', 'App.sln');
        const projectPath = path.join(os.tmpdir(), 'App', 'Lib', 'Lib.csproj');
        const document = { languageId: 'csharp', uri: { scheme: 'file', fsPath: path.join(os.tmpdir(), 'App', 'Lib', 'Class1.cs') } };
        const switched = () => mockExecuted.filter(entry => entry.command === 'csharp.changeProjectContext').map(entry => entry.args[1]);

        afterEach(() => { vi.restoreAllMocks(); });

        it('switches the open files to the picked framework, refreshes the tree, and Auto switches nothing back', async () => {
            activateOnce();
            vi.spyOn(SolutionService, 'getActiveSolution').mockReturnValue({
                solutionPath,
                projects: new Map([[projectPath, { name: 'Lib', projectPath, frameworks: ['net8.0', 'net10.0'] }]]),
                // Without a pick, the startup project's framework
                getActiveFramework: () => 'net8.0',
            } as never);
            const refresh = vi.spyOn(SolutionWebviewProvider.prototype, 'refresh').mockImplementation(() => undefined);
            (vscode.workspace as unknown as { textDocuments: unknown[] }).textDocuments = [document];
            try {
                // Auto first: a switch it made (to the startup project's net8.0) would come before the pick's
                await FrameworkChoice.set(solutionPath, undefined);
                await FrameworkChoice.set(solutionPath, 'net10.0');
                await waitFor(() => expect(switched()).toEqual([{ projectName: 'Lib', tfm: 'net10.0' }]));
                expect(refresh).toHaveBeenCalledTimes(2);
            } finally {
                (vscode.workspace as unknown as { textDocuments: unknown[] }).textDocuments = [];
            }
        });
    });
});
