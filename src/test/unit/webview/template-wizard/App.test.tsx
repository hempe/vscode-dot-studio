import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App, initialValues, templateLanguages } from '../../../../webview/template-wizard/App';
import { WizardInit, WizardMessage, WizardRequest, WizardTemplate } from '../../../../types/templateWizard';
import { wizardRequests } from '../../../../types/templateWizard';
import { pageContract, requestContract } from '../../helpers/contractTest';

const webapi: WizardTemplate = {
    id: 'Microsoft.Web.WebApi.CSharp.10.0', name: 'ASP.NET Core Web API', shortName: 'webapi', language: 'C#',
    description: 'A project template for creating a RESTful Web API', tags: ['Web', 'Web API'], defaultName: 'WebApplication', needsName: true,
    options: [
        { name: 'framework', symbol: 'Framework', type: 'choice', label: 'The target framework', defaultValue: 'net10.0', choices: [{ value: 'net10.0', description: 'Target net10.0' }, { value: 'net8.0', description: 'Target net8.0' }] },
        { name: 'use-controllers', symbol: 'UseControllers', type: 'bool', label: 'Whether to use controllers', defaultValue: 'false' },
        { name: 'client-id', symbol: 'ClientId', type: 'text', label: 'The Client ID', defaultValue: '1111' },
    ],
};
const classlib: WizardTemplate = {
    id: 'Microsoft.Common.Library.CSharp.10.0', name: 'Class Library', shortName: 'classlib', language: 'C#', recent: true,
    description: 'A project for creating a class library', tags: ['Common', 'Library'], defaultName: 'ClassLibrary1', needsName: true, options: [],
};
const projectInit: WizardInit = { kind: 'project', title: 'Add New Project', templates: [classlib, webapi], location: 'src', preferredValues: { framework: 'net8.0' } };

const templateNames = () => within(screen.getByRole('listbox')).getAllByRole('option').map(o => o.firstChild?.textContent);

function renderWizard(init: WizardInit) {
    const sent: WizardRequest[] = [];
    render(<App api={{ postMessage: message => sent.push(message) }} />);
    const receive = (message: WizardMessage) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
    receive({ type: 'init', payload: init });
    return { sent, receive };
}

describe('template wizard', () => {
    it('asks for its data when it opens', () => {
        const sent: WizardRequest[] = [];
        render(<App api={{ postMessage: message => sent.push(message) }} />);
        expect(sent).toEqual([{ type: 'ready' }]);
        expect(screen.getByText('Loading templates...')).toBeInTheDocument();
    });

    it('lists recent templates first and filters by search', () => {
        renderWizard(projectInit);
        expect(screen.getByText('Recently used')).toBeInTheDocument();
        expect(templateNames()).toEqual(['Class Library', 'ASP.NET Core Web API']);

        fireEvent.change(screen.getByLabelText('Search templates'), { target: { value: 'restful' } });
        expect(templateNames()).toEqual(['ASP.NET Core Web API']);
    });

    it('configures a project and creates it with its options', () => {
        const { sent } = renderWizard(projectInit);
        fireEvent.click(screen.getByText('ASP.NET Core Web API'));
        expect(screen.getByText('A project template for creating a RESTful Web API')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Next'));

        expect(screen.getByLabelText('Project name')).toHaveValue('WebApplication');
        expect(screen.getByLabelText('Location')).toHaveValue('src/WebApplication');
        fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Orders.Api' } });
        expect(screen.getByLabelText('Location')).toHaveValue('src/Orders.Api');
        expect(screen.getByLabelText('framework')).toHaveProperty('value', 'net8.0');
        expect(screen.getByText('More options (1)')).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText(/Whether to use controllers/));
        fireEvent.click(screen.getByText('Create'));

        expect(sent[sent.length - 1]).toEqual({
            type: 'create', templateId: webapi.id, name: 'Orders.Api', location: 'src/Orders.Api',
            values: { framework: 'net8.0', 'use-controllers': true, 'client-id': '1111' },
        });
    });

    it('keeps an edited location when the name changes', () => {
        renderWizard(projectInit);
        fireEvent.doubleClick(screen.getByText('Class Library'));
        fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'libs/Core' } });
        fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Core' } });
        expect(screen.getByLabelText('Location')).toHaveValue('libs/Core');
    });

    it('adds items from one page; config templates need no name', () => {
        const editorconfig: WizardTemplate = { id: 'editorconfig', name: 'EditorConfig file', tags: ['Config'], description: '', defaultName: 'EditorConfig', needsName: false, options: [] };
        const cls: WizardTemplate = { id: 'builtin:class', name: 'Class', language: 'C#', tags: ['Code'], description: 'An empty class', defaultName: 'Class1.cs', needsName: true, options: [] };
        const { sent, receive } = renderWizard({ kind: 'item', title: 'Add New Item to Models', templates: [cls, editorconfig], location: '/p/Models', preferredValues: {} });

        fireEvent.click(screen.getByText('EditorConfig file'));
        expect(screen.queryByLabelText('Name')).toBeNull();
        fireEvent.click(screen.getByText('Class'));
        expect(screen.getByLabelText('Name')).toHaveValue('Class1.cs');
        fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Customer' } });
        fireEvent.click(screen.getByText('Add'));
        expect(sent[sent.length - 1]).toEqual({ type: 'create', templateId: 'builtin:class', name: 'Customer', values: {} });

        receive({ type: 'error', message: 'Customer.cs already exists.' });
        expect(screen.getByRole('alert')).toHaveTextContent('Customer.cs already exists.');
    });
});

describe('languages, as Visual Studio\'s language filter (#195)', () => {
    const variant = (template: WizardTemplate, language: string, id: string): WizardTemplate => ({ ...template, id, language, recent: false });
    const consoleCs: WizardTemplate = {
        id: 'Microsoft.Common.Console.CSharp.10.0', name: 'Console App', shortName: 'console', language: 'C#',
        description: 'A console app', tags: ['Common', 'Console'], defaultName: 'ConsoleApp1', needsName: true, options: [],
    };
    const blank: WizardTemplate = { id: 'Microsoft.Standard.QuickStarts.Solution', name: 'Solution File', tags: ['Solution'], description: '', defaultName: 'Solution1', needsName: false, options: [] };
    const templates = [
        blank, consoleCs, variant(consoleCs, 'F#', 'Microsoft.Common.Console.FSharp.10.0'), variant(consoleCs, 'VB', 'Microsoft.Common.Console.VisualBasic.10.0'),
        { ...classlib, recent: false }, variant(classlib, 'VB', 'Microsoft.Common.Library.VisualBasic.10.0'),
    ];
    const rows = () => within(screen.getByRole('listbox', { name: 'Templates' })).getAllByRole('option').map(o => o.textContent);
    const pickLanguage = (label: string) => {
        fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
        fireEvent.click(within(screen.getByRole('listbox', { name: 'Language' })).getByText(label));
    };

    it('starts with the language used last and lists that language\'s templates (and those without a language)', () => {
        renderWizard({ ...projectInit, templates, language: 'VB' });
        expect(screen.getByRole('combobox', { name: 'Language' })).toHaveTextContent('Visual Basic');
        expect(rows()).toEqual(['Solution FileSolution', 'Console AppVisual Basic · Common, Console', 'Class LibraryVisual Basic · Common, Library']);
    });

    it('offers All languages and C#, F#, Visual Basic in Visual Studio\'s order; each language\'s template is its own entry', () => {
        renderWizard({ ...projectInit, templates, language: 'C#' });
        fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
        expect(within(screen.getByRole('listbox', { name: 'Language' })).getAllByRole('option').map(o => o.textContent))
            .toEqual(['All languages', 'C#', 'F#', 'Visual Basic']);
        fireEvent.click(within(screen.getByRole('listbox', { name: 'Language' })).getByText('All languages'));
        expect(rows().filter(row => row?.startsWith('Console App'))).toEqual([
            'Console AppC# · Common, Console', 'Console AppF# · Common, Console', 'Console AppVisual Basic · Common, Console',
        ]);
    });

    it('creates the template of the chosen language and sends the filter to remember', () => {
        const { sent } = renderWizard({ ...projectInit, templates, language: 'C#' });
        pickLanguage('F#');
        expect(rows()).toEqual(['Solution FileSolution', 'Console AppF# · Common, Console']);
        fireEvent.doubleClick(screen.getByText('Console App'));
        fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Tool' } });
        fireEvent.click(screen.getByText('Create'));
        expect(sent[sent.length - 1]).toMatchObject({ type: 'create', templateId: 'Microsoft.Common.Console.FSharp.10.0', name: 'Tool', language: 'F#' });
    });

    it('shows all languages when the one used last has no templates, and no filter for one language or for items', () => {
        renderWizard({ ...projectInit, templates, language: 'Q#' });
        expect(screen.getByRole('combobox', { name: 'Language' })).toHaveTextContent('All languages');
        cleanup();
        renderWizard(projectInit);
        expect(screen.queryByRole('button', { name: 'Language' })).toBeNull();
        cleanup();
        renderWizard({ kind: 'item', title: 'Add New Item', templates, location: '/p', preferredValues: {}, language: 'C#' });
        expect(screen.queryByRole('button', { name: 'Language' })).toBeNull();
    });

    it('lists the languages C# first, then F# and Visual Basic, then others', () => {
        expect(templateLanguages([variant(consoleCs, 'VB', 'a'), variant(consoleCs, 'Q#', 'b'), consoleCs, blank, variant(consoleCs, 'F#', 'c')])).toEqual(['C#', 'F#', 'VB', 'Q#']);
    });
});

describe('initialValues', () => {
    it('prefers wizard values the option allows, else the defaults', () => {
        expect(initialValues(webapi, { framework: 'net8.0' })).toEqual({ framework: 'net8.0', 'use-controllers': false, 'client-id': '1111' });
        expect(initialValues(webapi, { framework: 'net6.0' }).framework).toBe('net10.0');
    });

    it('creates a new solution with its first project, like Visual Studio\'s "Create a new project"', () => {
        const { sent, receive } = renderWizard({ ...projectInit, title: 'Create a New Project', location: '/home/me/source', newSolution: true });
        fireEvent.doubleClick(screen.getByText('ASP.NET Core Web API'));

        expect(screen.getByLabelText('Location')).toHaveValue('/home/me/source');
        fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Shop.Api' } });
        // The solution name follows the project name until it is edited
        expect(screen.getByLabelText('Solution name')).toHaveValue('Shop.Api');
        fireEvent.change(screen.getByLabelText('Solution name'), { target: { value: 'Shop' } });
        fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Shop.Web' } });
        expect(screen.getByLabelText('Solution name')).toHaveValue('Shop');

        fireEvent.click(screen.getByText('Browse...'));
        expect(sent[sent.length - 1]).toEqual({ type: 'browseFolder', current: '/home/me/source' });
        receive({ type: 'folderPicked', path: '/home/me/repos' });
        fireEvent.click(screen.getByText('Create'));

        expect(sent[sent.length - 1]).toEqual(expect.objectContaining({
            type: 'create', name: 'Shop.Web', location: '/home/me/repos', solutionName: 'Shop', sameDirectory: false,
        }));
    });

    it('places solution and project in one folder when asked', () => {
        const { sent } = renderWizard({ ...projectInit, location: '/src', newSolution: true });
        fireEvent.doubleClick(screen.getByText('Class Library'));
        fireEvent.click(screen.getByLabelText('Place solution and project in the same directory'));

        expect(screen.getByLabelText('Solution name')).toBeDisabled();
        fireEvent.click(screen.getByText('Create'));
        expect(sent[sent.length - 1]).toEqual(expect.objectContaining({ location: '/src', sameDirectory: true }));
    });
});

describe('the contract with TemplateWizardPanel', () => {
    requestContract(wizardRequests, {
        ready: { type: 'ready' },
        create: { type: 'create', templateId: 'classlib', name: 'Lib', location: 'src', values: { framework: 'net8.0', 'use-program-main': true }, solutionName: 'App', sameDirectory: false },
        browseFolder: { type: 'browseFolder', current: 'src' },
        cancel: { type: 'cancel' },
    });
    pageContract<WizardMessage>({
        init: { type: 'init', payload: projectInit },
        busy: { type: 'busy', busy: true },
        folderPicked: { type: 'folderPicked', path: '/repo/src' },
        error: { type: 'error', message: 'dotnet new failed.' },
    }, () => { renderWizard(projectInit); });
});
