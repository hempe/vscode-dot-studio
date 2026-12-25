// The Add New Project / Add New Item / Create a New Project wizard on the host: what its messages do, what it sends back
type Listener = (value: any) => void;

interface FakePanel {
    title: string;
    posted: any[];
    disposed: boolean;
    receive(request: unknown): Promise<void>;
}
const mockPanels: FakePanel[] = [];
const mockShowOpenDialog = vi.fn();
const mockShowTextDocument = vi.fn();

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const panel = {
                title,
                posted: [] as any[],
                disposed: false,
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                onDidDispose: (listener: () => void) => { panel.closeListeners.push(listener); return { dispose: () => undefined }; },
                closeListeners: [] as Array<() => void>,
                dispose: () => { panel.disposed = true; panel.closeListeners.splice(0).forEach(listener => listener()); },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
            };
            mockPanels.push(panel);
            return panel;
        },
        showOpenDialog: (...args: unknown[]) => mockShowOpenDialog(...args),
        showTextDocument: (...args: unknown[]) => mockShowTextDocument(...args),
    },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath }) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
const mockTemplates = {
    createItem: vi.fn(), createNewSolution: vi.fn(), createProject: vi.fn(),
    newItemWizard: vi.fn(), newProjectWizard: vi.fn(), newSolutionWizard: vi.fn(), rememberProjectLanguage: vi.fn(),
};
vi.mock('../../../../services/templates/templateService', () => ({
    createItem: (...args: unknown[]) => mockTemplates.createItem(...args),
    createNewSolution: (...args: unknown[]) => mockTemplates.createNewSolution(...args),
    createProject: (...args: unknown[]) => mockTemplates.createProject(...args),
    newItemWizard: (...args: unknown[]) => mockTemplates.newItemWizard(...args),
    newProjectWizard: (...args: unknown[]) => mockTemplates.newProjectWizard(...args),
    newSolutionWizard: (...args: unknown[]) => mockTemplates.newSolutionWizard(...args),
    rememberProjectLanguage: (...args: unknown[]) => mockTemplates.rememberProjectLanguage(...args),
}));
let mockSolution: any;
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => mockSolution } }));

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { openNewItemWizard, openNewProjectWizard, openNewSolutionWizard, TemplateWizardPanel } from '../../../../webview/providers/TemplateWizardPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {} } as never;
import { SaveCancelledError } from '../../../../core/saveCancelled';

const lastPanel = () => mockPanels[mockPanels.length - 1];
const createRequest = (extra: object = {}) => ({ type: 'create', templateId: 'console', name: ' App ', values: {}, ...extra });

beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
beforeEach(() => {
    mockPanels.length = 0;
    mockSolution = undefined;
    vi.clearAllMocks();
});

describe('template wizard', () => {

    it('sends the templates once the page is ready', async () => {
        TemplateWizardPanel.open(ctx, 'Wizard', async () => (({
            templates: ['console']
        }) as any), async () => undefined);
        await lastPanel().receive({ type: 'ready' });
        expect(lastPanel().posted).toEqual([{ type: 'init', payload: { templates: ['console'] } }]);
    });

    it('shows an error when the templates cannot be loaded', async () => {
        TemplateWizardPanel.open(ctx, 'Wizard', async () => { throw new Error('dotnet missing'); }, async () => undefined);
        await lastPanel().receive({ type: 'ready' });
        expect(lastPanel().posted).toEqual([{ type: 'error', message: 'Loading the templates failed: Error: dotnet missing' }]);
    });

    it('closes after creating', async () => {
        const create = vi.fn(async () => undefined);
        TemplateWizardPanel.open(ctx, 'Wizard', async () => (({}) as any), create);
        await lastPanel().receive(createRequest());
        expect(create).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'console' }));
        expect(lastPanel().posted).toEqual([{ type: 'busy', busy: true }]);
        expect(lastPanel().disposed).toBe(true);
    });

    it('stays open with the error when creating fails, and can create again', async () => {
        const create = vi.fn().mockResolvedValueOnce('The folder exists').mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(undefined);
        TemplateWizardPanel.open(ctx, 'Wizard', async () => (({}) as any), create);
        await lastPanel().receive(createRequest());
        await lastPanel().receive(createRequest());
        expect(lastPanel().posted).toEqual([
            { type: 'busy', busy: true }, { type: 'error', message: 'The folder exists' }, { type: 'busy', busy: false },
            { type: 'busy', busy: true }, { type: 'error', message: 'Error: boom' }, { type: 'busy', busy: false },
        ]);
        expect(lastPanel().disposed).toBe(false);
        await lastPanel().receive(createRequest());
        expect(lastPanel().disposed).toBe(true);
    });

    it('ignores pressing Create again while a creation runs', async () => {
        let finish: (value: string | undefined) => void = () => undefined;
        const create = vi.fn(() => new Promise<string | undefined>(resolve => { finish = resolve; }));
        TemplateWizardPanel.open(ctx, 'Wizard', async () => (({}) as any), create);
        const first = lastPanel().receive(createRequest());
        await lastPanel().receive(createRequest());
        finish(undefined);
        await first;
        expect(create).toHaveBeenCalledTimes(1);
    });

    it('sends the folder picked with Browse, and nothing when the dialog is cancelled', async () => {
        TemplateWizardPanel.open(ctx, 'Wizard', async () => (({}) as any), async () => undefined);
        mockShowOpenDialog.mockResolvedValueOnce([{ fsPath: '/repo/src' }]).mockResolvedValueOnce(undefined);
        await lastPanel().receive({ type: 'browseFolder', current: '/repo' });
        await lastPanel().receive({ type: 'browseFolder', current: '' });
        expect(mockShowOpenDialog.mock.calls[0][0].defaultUri).toEqual({ fsPath: '/repo' });
        expect(mockShowOpenDialog.mock.calls[1][0].defaultUri).toBeUndefined();
        expect(lastPanel().posted).toEqual([{ type: 'folderPicked', path: '/repo/src' }]);
    });

    it('closes on Cancel', async () => {
        TemplateWizardPanel.open(ctx, 'Wizard', async () => (({}) as any), async () => undefined);
        await lastPanel().receive({ type: 'cancel' });
        expect(lastPanel().disposed).toBe(true);
    });
});

describe('Add New Project', () => {
    it('creates the project with the trimmed name, in the solution folder it was started on', async () => {
        mockTemplates.createProject.mockResolvedValue(undefined);
        await openNewProjectWizard(ctx, 'src/libs');
        expect(lastPanel().title).toBe('Add New Project');
        await lastPanel().receive({ type: 'ready' });
        expect(mockTemplates.newProjectWizard).toHaveBeenCalledWith('src/libs');
        await lastPanel().receive(createRequest({ location: 'src/App' }));
        expect(mockTemplates.createProject).toHaveBeenCalledWith('console', 'App', 'src/App', {}, 'src/libs');
    });

    it('remembers the language filter of a created project for the next wizard, not of a failed one (#195)', async () => {
        mockTemplates.createProject.mockResolvedValueOnce('dotnet new failed').mockResolvedValueOnce(undefined);
        await openNewProjectWizard(ctx);
        await lastPanel().receive(createRequest({ language: 'F#' }));
        expect(mockTemplates.rememberProjectLanguage).not.toHaveBeenCalled();
        await lastPanel().receive(createRequest({ language: 'F#' }));
        expect(mockTemplates.rememberProjectLanguage).toHaveBeenCalledWith('F#');
    });

    it('uses the name as the location when none is given', async () => {
        mockTemplates.createProject.mockResolvedValue(undefined);
        await openNewProjectWizard(ctx);
        await lastPanel().receive(createRequest());
        expect(mockTemplates.createProject).toHaveBeenCalledWith('console', 'App', ' App ', {}, undefined);
    });

    it('saves a temporary solution first, and opens nothing when saving is cancelled', async () => {
        mockSolution = { isTemporary: true, ensureSavedForNewProject: vi.fn(async () => { throw new SaveCancelledError(); }) };
        await openNewProjectWizard(ctx);
        expect(mockSolution.ensureSavedForNewProject).toHaveBeenCalled();
        expect(mockPanels).toHaveLength(0);

        mockSolution.ensureSavedForNewProject = vi.fn(async () => undefined);
        await openNewProjectWizard(ctx);
        expect(mockPanels).toHaveLength(1);
    });

    it('passes on other failures of saving the temporary solution', async () => {
        mockSolution = { isTemporary: true, ensureSavedForNewProject: async () => { throw new Error('disk full'); } };
        await expect(openNewProjectWizard(ctx)).rejects.toThrow('disk full');
        expect(mockPanels).toHaveLength(0);
    });
});

describe('Add New Item', () => {
    it('opens the new file and closes', async () => {
        mockTemplates.createItem.mockResolvedValue({ file: '/repo/App/Models/Customer.cs' });
        openNewItemWizard(ctx, '/repo/App/Models', '/repo/App/App.csproj');
        expect(lastPanel().title).toBe('Add New Item: Models');
        await lastPanel().receive({ type: 'ready' });
        expect(mockTemplates.newItemWizard).toHaveBeenCalledWith('/repo/App/Models', '/repo/App/App.csproj');
        await lastPanel().receive(createRequest({ name: ' Customer ' }));
        expect(mockTemplates.createItem).toHaveBeenCalledWith('console', '/repo/App/Models', 'Customer', '/repo/App/App.csproj', {});
        expect(mockShowTextDocument).toHaveBeenCalledWith({ fsPath: '/repo/App/Models/Customer.cs' });
        expect(lastPanel().disposed).toBe(true);
    });

    it('hands the new file to the Solution Explorer to select it (#124), not when it fails', async () => {
        const created = vi.fn();
        mockTemplates.createItem.mockResolvedValueOnce({ error: 'Customer.cs exists' }).mockResolvedValueOnce({ file: '/repo/App/Models/Customer.cs', files: ['/repo/App/Models/Customer.cs'] });
        openNewItemWizard(ctx, '/repo/App/Models', '/repo/App/App.csproj', undefined, created);
        await lastPanel().receive(createRequest());
        expect(created).not.toHaveBeenCalled();
        await lastPanel().receive(createRequest());
        expect(created).toHaveBeenCalledWith('/repo/App/Models/Customer.cs');
    });

    it('stays open with the error when the item cannot be created', async () => {
        mockTemplates.createItem.mockResolvedValue({ error: 'Customer.cs exists' });
        openNewItemWizard(ctx, '/repo/App', '/repo/App/App.csproj');
        await lastPanel().receive(createRequest());
        expect(mockShowTextDocument).not.toHaveBeenCalled();
        expect(lastPanel().posted).toContainEqual({ type: 'error', message: 'Customer.cs exists' });
        expect(lastPanel().disposed).toBe(false);
    });
});

describe('Create a New Project', () => {
    it('creates the new solution with the request', async () => {
        mockTemplates.newSolutionWizard.mockResolvedValue({ templates: [] });
        mockTemplates.createNewSolution.mockResolvedValue(undefined);
        openNewSolutionWizard(ctx);
        expect(lastPanel().title).toBe('Create a New Project');
        await lastPanel().receive({ type: 'ready' });
        expect(lastPanel().posted).toEqual([{ type: 'init', payload: { templates: [] } }]);
        await lastPanel().receive(createRequest());
        expect(mockTemplates.createNewSolution).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'console' }));
        expect(lastPanel().disposed).toBe(true);
    });

    it('remembers the language filter before the solution opens, maybe in another window (#195)', async () => {
        mockTemplates.createNewSolution.mockResolvedValue(undefined);
        openNewSolutionWizard(ctx);
        await lastPanel().receive(createRequest({ language: 'VB' }));
        expect(mockTemplates.rememberProjectLanguage).toHaveBeenCalledWith('VB');
        expect(mockTemplates.rememberProjectLanguage.mock.invocationCallOrder[0]).toBeLessThan(mockTemplates.createNewSolution.mock.invocationCallOrder[0]);
    });
});
