import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock('vscode', () => ({ env: { language: 'en' } }), { virtual: true });

/** A panel's entry points, recording the context and arguments they are called with */
const mockCalls: { panel: string; method: string; args: unknown[] }[] = [];
const panel = (name: string, methods = ['show']) => ({
    [name]: Object.fromEntries([
        ...methods.map(method => [method, (...args: unknown[]) => { mockCalls.push({ panel: name, method, args }); }]),
        ['loadNls', () => ({ nls: true })],
    ]),
});
const mockPick = vi.fn();
vi.mock('../../../webview/providers/RefactoringPanel', () => ({ RefactoringPanel: { pick: (...args: unknown[]) => mockPick(...args) } }));
vi.mock('../../../services/refactoring/refactorings', () => ({ Refactorings: class { constructor(public uri: unknown, public pick: (...args: unknown[]) => unknown) { } } }));
vi.mock('../../../webview/providers/PublishPanel', () => panel('PublishPanel'));
vi.mock('../../../webview/providers/ProjectPropertiesPanel', () => panel('ProjectPropertiesPanel', ['show', 'showForActiveEditorOrPick']));
vi.mock('../../../webview/providers/FilePropertiesPanel', () => panel('FilePropertiesPanel'));
vi.mock('../../../webview/providers/ConfigurationManagerPanel', () => panel('ConfigurationManagerPanel'));
vi.mock('../../../webview/providers/StartupProjectsPanel', () => panel('StartupProjectsPanel'));
vi.mock('../../../webview/providers/OptionsPanel', () => panel('OptionsPanel'));
vi.mock('../../../webview/providers/DotnetToolsPanel', () => panel('DotnetToolsPanel'));
vi.mock('../../../webview/providers/ExceptionSettingsPanel', () => panel('ExceptionSettingsPanel', ['show', 'continueWhenUnhandled', 'deleteTypes']));
vi.mock('../../../services/debug/exceptionSettings/exceptionSettingsCommands', () => ({ breakWhenThrown: () => 'breaks' }));
const mockWizard = (name: string) => (...args: unknown[]) => { mockCalls.push({ panel: 'TemplateWizard', method: name, args }); };
vi.mock('../../../webview/providers/TemplateWizardPanel', () => ({
    openNewProjectWizard: mockWizard('openNewProjectWizard'),
    openNewItemWizard: mockWizard('openNewItemWizard'),
    openNewSolutionItemWizard: mockWizard('openNewSolutionItemWizard'),
    openNewSolutionWizard: mockWizard('openNewSolutionWizard'),
}));

const extensionUri = { fsPath: '/ext' };
const workspaceState = { get: () => undefined };
const context = { extensionUri, workspaceState, extension: { packageJSON: { name: 'x' } } };

// Finding 11: the forms got their extension folder from static fields the loader set with `??=`; a load before the activation
// left them unset and the tab failed later. Now the loader hands them the context as an argument, bound into what it returns.
describe('features loaded before the activation', () => {
    it('fail at the load, not later with an extension folder that is not set', async () => {
        let load: Promise<unknown> | undefined;
        vi.isolateModules(() => {
            const fresh = require('../../../features/loaders') as typeof import('../../../features/loaders');
            load = fresh.publishPanel();
        });
        await expect(load).rejects.toThrow(/before the activation/);
    });
});

describe('features loaded when first used', () => {
    let features: typeof import('../../../features/loaders');
    beforeAll(() => {
        features = require('../../../features/loaders');
        features.initFeatures(context as never);
    });
    beforeEach(() => { mockCalls.length = 0; });

    it('the refactorings: their service and form get the extension folder (the form loads its webview from there)', async () => {
        const refactorings = await features.refactorings() as unknown as { uri: unknown; pick: (title: string, form: unknown) => unknown };
        expect(refactorings.uri).toBe(extensionUri);
        mockPick.mockResolvedValue('choice');
        // Handed in: the service does not import the panel
        await expect(refactorings.pick('Extract Interface', { kind: 'extractInterface' })).resolves.toBe('choice');
        expect(mockPick).toHaveBeenCalledWith(context, 'Extract Interface', { kind: 'extractInterface' });
    });

    it.each([
        ['publishPanel', 'PublishPanel', ['/a/App.csproj']],
        ['configurationManagerPanel', 'ConfigurationManagerPanel', []],
        ['startupProjectsPanel', 'StartupProjectsPanel', []],
        ['dotnetToolsPanel', 'DotnetToolsPanel', []],
        ['filePropertiesPanel', 'FilePropertiesPanel', ['/a/Program.cs', '/a/App.csproj']],
        ['projectPropertiesPanel', 'ProjectPropertiesPanel', ['/a/App.csproj']],
    ] as const)('%s opens with the context', async (loader, name, args) => {
        const loaded = await features[loader]() as unknown as { show(...args: unknown[]): void };
        loaded.show(...args);
        expect(mockCalls).toEqual([{ panel: name, method: 'show', args: [context, ...args] }]);
    });

    it('the project properties from the palette get the context too', async () => {
        await (await features.projectPropertiesPanel()).showForActiveEditorOrPick();
        expect(mockCalls).toEqual([{ panel: 'ProjectPropertiesPanel', method: 'showForActiveEditorOrPick', args: [context] }]);
    });

    it('Options reads the manifest from the context and its texts once, in VS Code\'s language', async () => {
        (await features.optionsPanel()).show();
        expect(mockCalls).toEqual([{ panel: 'OptionsPanel', method: 'show', args: [context, { nls: true }] }]);
    });

    it('the template wizards open with the context', async () => {
        const wizard = await features.templateWizard();
        await wizard.openNewProjectWizard('src');
        wizard.openNewItemWizard('/a/Models', '/a/App.csproj');
        await wizard.openNewSolutionItemWizard('node' as never);
        wizard.openNewSolutionWizard();
        expect(mockCalls).toEqual([
            { panel: 'TemplateWizard', method: 'openNewProjectWizard', args: [context, 'src'] },
            { panel: 'TemplateWizard', method: 'openNewItemWizard', args: [context, '/a/Models', '/a/App.csproj'] },
            { panel: 'TemplateWizard', method: 'openNewSolutionItemWizard', args: [context, 'node'] },
            { panel: 'TemplateWizard', method: 'openNewSolutionWizard', args: [context] },
        ]);
    });

    it('Exception Settings: the window with the context, its rows\' menu and the commands of a stop', async () => {
        const exceptionSettings = await features.exceptionSettings();
        exceptionSettings.show();
        await exceptionSettings.continueWhenUnhandled({ exceptionType: 'System.Exception' });
        await exceptionSettings.deleteTypes({ exceptionType: 'My.Error' });
        expect(mockCalls).toEqual([
            { panel: 'ExceptionSettingsPanel', method: 'show', args: [context] },
            { panel: 'ExceptionSettingsPanel', method: 'continueWhenUnhandled', args: [{ exceptionType: 'System.Exception' }] },
            { panel: 'ExceptionSettingsPanel', method: 'deleteTypes', args: [{ exceptionType: 'My.Error' }] },
        ]);
        expect(exceptionSettings.breakWhenThrown()).toBe('breaks');
    });
});

// 1.5 review nit 15: the NuGet editor's and the Test Explorer's loaders in extension.ts kept a failed load for the session (`??=`)
describe('lazy', () => {
    const { lazy } = require('../../../features/loaders') as typeof import('../../../features/loaders');

    it('loads once', async () => {
        const load = vi.fn(async () => 1);
        const get = lazy(load);
        expect(await get()).toBe(1);
        expect(await get()).toBe(1);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('a failed load is tried again on the next call', async () => {
        const load = vi.fn<Promise<number>, []>().mockRejectedValueOnce(new Error('load failed')).mockResolvedValueOnce(2);
        const get = lazy(load);
        await expect(get()).rejects.toThrow('load failed');
        expect(await get()).toBe(2);
    });
});
