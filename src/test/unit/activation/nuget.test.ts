// The activation's NuGet wiring (src/activation/nuget.ts): the newer versions under Dependencies > Packages, NuGet in project files,
// the central package watchers and the NuGet Package Manager's editor. They were closures in activate(), seen only in the real editor.
const mockOpenListeners: ((document: unknown) => void)[] = [];
const mockEditors: { viewType: string; provider: { resolveCustomTextEditor(...args: unknown[]): Promise<unknown> }; dispose: jest.Mock }[] = [];
const mockOpenDocuments: unknown[] = [];

jest.mock('vscode', () => ({
    workspace: {
        get textDocuments() { return mockOpenDocuments; },
        onDidOpenTextDocument: (listener: (document: unknown) => void) => {
            mockOpenListeners.push(listener);
            return { dispose: () => mockOpenListeners.splice(mockOpenListeners.indexOf(listener), 1) };
        },
        getConfiguration: () => ({ get: (_key: string, fallback?: unknown) => fallback }),
    },
    window: {
        registerCustomEditorProvider: (viewType: string, provider: never) => {
            const registration = { viewType, provider, dispose: jest.fn() };
            mockEditors.push(registration);
            return registration;
        },
        createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined, onDidChangeLogLevel: () => ({ dispose: () => undefined }) }),
    },
    LogLevel: { Off: 0, Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5 },
}), { virtual: true });

jest.mock('../../../services/nuget/packageNodes', () => ({ setPackageUpdateNotes: jest.fn() }));
jest.mock('../../../services/nuget/feedAuth', () => ({ setFeedSources: jest.fn() }));

import { waitFor } from '@testing-library/react';
import { NuGetDeps, projectFileNuGetOnOpen, registerNuGet } from '../../../activation/nuget';
import { setPackageUpdateNotes } from '../../../services/nuget/packageNodes';
import { setFeedSources } from '../../../services/nuget/feedAuth';
import type { PackageUpdateNotes } from '../../../services/nuget/packageUpdateNotes';

/** The notes registerNuGet handed to the package nodes last */
const notes = () => (setPackageUpdateNotes as jest.Mock).mock.calls.slice(-1)[0][0] as PackageUpdateNotes;
const packageUpdateNote = (projectPath: string, packageId: string) => notes().noteFor(projectPath, packageId);

const document = (fileName: string, scheme = 'file') => ({ fileName, uri: { scheme } });

function fakeDeps(overrides: Partial<NuGetDeps> = {}) {
    const evaluated: ((projectPath: string) => void)[] = [];
    const watchers = { recheck: jest.fn(async () => undefined), dispose: jest.fn() };
    const editorProvider = { resolveCustomTextEditor: jest.fn(async () => undefined), dispose: jest.fn() };
    const base = {
        subscriptions: [] as { dispose(): unknown }[],
        refreshTree: jest.fn(),
        checkForUpdates: jest.fn(() => true),
        projectEvaluated: jest.fn((listener: (projectPath: string) => void) => { evaluated.push(listener); return { dispose: jest.fn() }; }),
        outdatedForTree: jest.fn(async () => [{ id: 'Serilog', latest: '4.3.0' }]),
        packageSources: jest.fn(async () => []),
        loadProjectFileNuGet: jest.fn(async () => [{ dispose: jest.fn() }]),
        createCentralPackageWatchers: jest.fn(() => watchers),
        loadEditorProvider: jest.fn(async (_onFocus: () => Promise<void>) => editorProvider),
    };
    const deps = { ...base, ...overrides } as typeof base;
    return { deps, evaluated, watchers, editorProvider };
}


beforeEach(() => {
    mockOpenListeners.length = 0;
    mockEditors.length = 0;
    mockOpenDocuments.length = 0;
});

describe('projectFileNuGetOnOpen', () => {
    it('loads NuGet in project files with the first project or props file, once, and keeps its registrations', async () => {
        const { deps } = fakeDeps();
        const opened = projectFileNuGetOnOpen(deps);
        opened([document('/repo/Program.cs'), document('/repo/Web/Web.csproj', 'git')]);
        expect(deps.loadProjectFileNuGet).not.toHaveBeenCalled();
        opened([document('/repo/Web/Web.csproj')]);
        opened([document('/repo/Directory.Packages.props')]);
        await waitFor(() => expect(deps.subscriptions).toHaveLength(1));
        expect(deps.loadProjectFileNuGet).toHaveBeenCalledTimes(1);
    });

    it('a failed load is tried again with the next such file', async () => {
        const { deps } = fakeDeps();
        deps.loadProjectFileNuGet.mockRejectedValueOnce(new Error('chunk missing'));
        const opened = projectFileNuGetOnOpen(deps);
        opened([document('/repo/Web/Web.csproj')]);
        // Opened again until the failed load is given up and tried anew
        await waitFor(() => {
            opened([document('/repo/Web/Web.csproj')]);
            expect(deps.loadProjectFileNuGet).toHaveBeenCalledTimes(2);
        });
        await waitFor(() => expect(deps.subscriptions).toHaveLength(1));
    });
});

describe('registerNuGet', () => {
    it('registers the NuGet Package Manager\'s editor; its provider is made with the first editor, once, and released with the extension', async () => {
        const { deps, watchers, editorProvider } = fakeDeps();
        const nuget = registerNuGet(deps);
        expect(mockEditors.map(editor => editor.viewType)).toEqual(['shinobi.nugetPackageManager']);
        expect(deps.subscriptions).toContain(mockEditors[0]);
        expect(deps.loadEditorProvider).not.toHaveBeenCalled();

        await mockEditors[0].provider.resolveCustomTextEditor('document', 'panel', 'token');
        expect(await nuget.editorProvider()).toBe(editorProvider);
        expect(deps.loadEditorProvider).toHaveBeenCalledTimes(1);
        expect(editorProvider.resolveCustomTextEditor).toHaveBeenCalledWith('document', 'panel', 'token');
        expect(deps.subscriptions).toContain(editorProvider);

        // The editor's focus looks again at the central package files outside the workspace
        await deps.loadEditorProvider.mock.calls[0][0]();
        expect(watchers.recheck).toHaveBeenCalled();
        expect(deps.subscriptions).toContain(watchers);
    });

    it('a project or props file already open loads NuGet in project files; one opened later does too', async () => {
        mockOpenDocuments.push(document('/repo/Program.cs'));
        const { deps } = fakeDeps();
        registerNuGet(deps);
        expect(deps.loadProjectFileNuGet).not.toHaveBeenCalled();
        expect(mockOpenListeners).toHaveLength(1);
        mockOpenListeners[0](document('/repo/Directory.Build.props'));
        expect(deps.loadProjectFileNuGet).toHaveBeenCalledTimes(1);
    });

    it('notes newer versions under Dependencies > Packages, shows the tree again when they come in, and asks again after an evaluation', async () => {
        const { deps, evaluated } = fakeDeps();
        registerNuGet(deps);
        expect(packageUpdateNote('/repo/Web/Web.csproj', 'Serilog')).toBeUndefined();
        await waitFor(() => expect(deps.refreshTree).toHaveBeenCalledTimes(1));
        expect(packageUpdateNote('/repo/Web/Web.csproj', 'Serilog')).toBe('4.3.0');

        evaluated.forEach(listener => listener('/repo/Web/Web.csproj'));
        expect(packageUpdateNote('/repo/Web/Web.csproj', 'Serilog')).toBeUndefined();
        await waitFor(() => expect(deps.outdatedForTree).toHaveBeenCalledTimes(2));
    });

    it('hands the package sources to the expired-token message', async () => {
        const { deps } = fakeDeps();
        registerNuGet(deps);
        await (setFeedSources as jest.Mock).mock.calls.slice(-1)[0][0]();
        expect(deps.packageSources).toHaveBeenCalled();
    });

    it('asks for no newer versions while shinobi.nuget.checkForUpdates is off', async () => {
        const { deps } = fakeDeps({ checkForUpdates: jest.fn(() => false) });
        registerNuGet(deps);
        expect(packageUpdateNote('/repo/Web/Web.csproj', 'Serilog')).toBeUndefined();
        expect(deps.outdatedForTree).not.toHaveBeenCalled();
    });
});
