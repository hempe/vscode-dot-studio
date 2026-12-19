jest.mock('vscode', () => ({ env: { language: 'en' } }), { virtual: true });

const panel = (name: string) => ({ [name]: class { static extensionUri: unknown; static state: unknown; static manifest: unknown; static nls: unknown; static loadNls() { return { nls: true }; } } });
jest.mock('../../../webview/providers/RefactoringPanel', () => panel('RefactoringPanel'));
jest.mock('../../../services/refactoring/refactorings', () => ({ Refactorings: class { constructor(public uri: unknown) { } } }));
jest.mock('../../../webview/providers/PublishPanel', () => panel('PublishPanel'));
jest.mock('../../../webview/providers/ProjectPropertiesPanel', () => panel('ProjectPropertiesPanel'));
jest.mock('../../../webview/providers/ConfigurationManagerPanel', () => panel('ConfigurationManagerPanel'));
jest.mock('../../../webview/providers/StartupProjectsPanel', () => panel('StartupProjectsPanel'));
jest.mock('../../../webview/providers/OptionsPanel', () => panel('OptionsPanel'));
jest.mock('../../../webview/providers/DotnetToolsPanel', () => panel('DotnetToolsPanel'));
jest.mock('../../../webview/providers/TemplateWizardPanel', () => panel('TemplateWizardPanel'));

import * as features from '../../../features/loaders';

const extensionUri = { fsPath: '/ext' };
const workspaceState = { get: () => undefined };

// The forms used to get their extension folder in activate(); now in their chunk's loader, whichever caller loads them first
describe('features loaded when first used', () => {
    beforeAll(() => features.initFeatures({ extensionUri, workspaceState, extension: { packageJSON: { name: 'x' } } } as never));

    it('the refactorings: their form knows the extension folder (it loads the webview from there)', async () => {
        const refactorings = await features.refactorings() as unknown as { uri: unknown };
        expect(refactorings.uri).toBe(extensionUri);
        const { RefactoringPanel } = await import('../../../webview/providers/RefactoringPanel');
        expect(RefactoringPanel.extensionUri).toBe(extensionUri);
    });

    it.each([
        'publishPanel',
        'projectPropertiesPanel',
        'configurationManagerPanel',
        'startupProjectsPanel',
        'optionsPanel',
        'dotnetToolsPanel',
    ] as const)('%s knows the extension folder', async loader => {
        const loaded = await features[loader]() as unknown as { extensionUri: unknown };
        expect(loaded.extensionUri).toBe(extensionUri);
    });

    it('the template wizard knows the extension folder', async () => {
        expect((await features.templateWizard()).TemplateWizardPanel.extensionUri).toBe(extensionUri);
    });

    it('Publish keeps its state in the workspace, Options reads the manifest', async () => {
        expect((await features.publishPanel()).state).toBe(workspaceState);
        expect((await features.optionsPanel()).manifest).toEqual({ name: 'x' });
    });
});
