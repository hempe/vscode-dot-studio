import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../../../webview/scaffold-wizard/App';
import { ScaffoldInit, ScaffoldWizardMessage, ScaffoldWizardRequest } from '../../../../types/scaffolding';
import { IDENTITY_FILES, SCAFFOLDERS } from '../../../../services/scaffolding/scaffolders';
import { scaffoldWizardRequests } from '../../../../types/scaffolding';
import { pageContract, requestContract } from '../../helpers/contractTest';

const init: ScaffoldInit = {
    projectName: 'Shop.Web',
    folder: 'Controllers',
    scaffolders: SCAFFOLDERS,
    models: [{ fullName: 'Shop.Web.Category', name: 'Category' }, { fullName: 'Shop.Web.Product', name: 'Product' }],
    dbContexts: [{ fullName: 'Shop.Web.ShopContext', name: 'ShopContext' }],
    newDbContextName: 'Shop.Web.Data.ShopWebContext',
    provider: 'sqlite',
    identityFiles: IDENTITY_FILES,
    usesRazorPages: true,
};

function renderWizard(payload: ScaffoldInit = init) {
    const sent: ScaffoldWizardRequest[] = [];
    render(<App api={{ postMessage: message => sent.push(message) }} />);
    const receive = (message: ScaffoldWizardMessage) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
    receive({ type: 'init', payload });
    return { sent, receive };
}

const scaffolderNames = () => within(screen.getByRole('listbox', { name: 'Scaffolders' })).getAllByRole('option').map(o => o.textContent);
const choose = (name: string) => {
    fireEvent.click(screen.getByRole('option', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
};

describe('scaffold wizard', () => {
    it('asks for its data when it opens', () => {
        const sent: ScaffoldWizardRequest[] = [];
        render(<App api={{ postMessage: message => sent.push(message) }} />);
        expect(sent).toEqual([{ type: 'ready' }]);
    });

    it('lists the scaffolders like Add New Item lists templates: search box, category, an icon per entry, the description of the selected one', () => {
        renderWizard();
        expect(scaffolderNames()).toHaveLength(SCAFFOLDERS.length);
        expect(screen.getByLabelText('Search scaffolders')).toBeInTheDocument();
        expect(within(screen.getByRole('listbox', { name: 'Scaffolders' })).getAllByRole('option').every(o => o.querySelector('.codicon'))).toBe(true);
        expect(document.querySelector('.templates.fill')).not.toBeNull();
        expect(document.querySelector('.buttons')).not.toBeNull();
        fireEvent.change(screen.getByLabelText('Search scaffolders'), { target: { value: 'identity' } });
        expect(scaffolderNames()).toEqual(['Identity']);
        fireEvent.change(screen.getByLabelText('Search scaffolders'), { target: { value: '' } });
        fireEvent.click(screen.getByLabelText('Category'));
        fireEvent.click(screen.getByRole('option', { name: 'Razor Pages' }));
        expect(scaffolderNames()).toEqual(['Razor Page - Empty', 'Razor Pages using Entity Framework (CRUD)']);
        fireEvent.click(screen.getByRole('option', { name: 'Razor Pages using Entity Framework (CRUD)' }));
        expect(screen.getByText(/Create, Delete, Details, Edit, Index/)).toBeInTheDocument();
    });

    it('the list is one Tab stop (#202): the arrows, Home/End and type-to-find move and select', () => {
        renderWizard();
        const options = () => within(screen.getByRole('listbox', { name: 'Scaffolders' })).getAllByRole('option');
        const stops = () => options().filter(option => option.tabIndex >= 0).map(option => option.textContent);
        const selected = () => options().filter(option => option.getAttribute('aria-selected') === 'true').map(option => option.textContent);
        expect(stops()).toHaveLength(1);
        const first = options()[0];
        first.focus();
        fireEvent.keyDown(first, { key: 'ArrowDown' });
        expect(document.activeElement).toBe(options()[1]);
        expect(selected()).toEqual([options()[1].textContent]);
        expect(stops()).toEqual(selected());
        fireEvent.keyDown(options()[1], { key: 'End' });
        expect(selected()).toEqual([options()[options().length - 1].textContent]);
        fireEvent.keyDown(document.activeElement!, { key: 'i' });
        expect(selected()).toEqual(['Identity']);
        expect(stops()).toEqual(['Identity']);
    });

    it('MVC controller with views: model, existing DbContext (its provider fixed), views options, the name following the model', () => {
        const { sent } = renderWizard();
        choose('MVC Controller with views, using Entity Framework');
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Add MVC Controller with views, using Entity Framework');
        expect(screen.getByLabelText('Controller name')).toHaveValue('CategoriesController');
        fireEvent.click(screen.getByLabelText('Model class'));
        fireEvent.click(screen.getByRole('option', { name: 'Product (Shop.Web)' }));
        expect(screen.getByLabelText('Controller name')).toHaveValue('ProductsController');
        expect(screen.getByLabelText('Database provider')).toBeDisabled();
        fireEvent.click(screen.getByLabelText('Reference script libraries'));
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(sent.pop()).toEqual({
            type: 'create', request: {
                scaffolder: 'mvcControllerEf', name: 'ProductsController', model: 'Shop.Web.Product', dbContext: 'Shop.Web.ShopContext', newDbContext: false,
                provider: 'sqlite', generateViews: true, referenceScripts: false, useLayout: true, layout: '', identityFiles: [], userClass: '', overwrite: false,
            },
        });
    });

    it('a new DbContext: its name and the provider to choose', () => {
        const { sent } = renderWizard();
        choose('Razor Pages using Entity Framework (CRUD)');
        expect(screen.queryByLabelText('Controller name')).toBeNull();
        fireEvent.click(screen.getByLabelText('DbContext class'));
        fireEvent.click(screen.getByRole('option', { name: 'New DbContext...' }));
        expect(screen.getByLabelText('New DbContext name')).toHaveValue('Shop.Web.Data.ShopWebContext');
        expect(screen.getByLabelText('Database provider')).not.toBeDisabled();
        fireEvent.click(screen.getByLabelText('Database provider'));
        fireEvent.click(screen.getByRole('option', { name: 'PostgreSQL' }));
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        const request = (sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request;
        expect(request).toMatchObject({ scaffolder: 'razorPagesEf', model: 'Shop.Web.Category', dbContext: 'Shop.Web.Data.ShopWebContext', newDbContext: true, provider: 'postgres' });
    });

    it('an empty controller: only the name; a bad name disables Add with the reason', () => {
        const { sent } = renderWizard();
        choose('API Controller - Empty');
        expect(screen.getByLabelText('Controller name')).toHaveValue('ValuesController');
        expect(screen.queryByLabelText('Model class')).toBeNull();
        fireEvent.change(screen.getByLabelText('Controller name'), { target: { value: 'Values' } });
        expect(screen.getByText("A controller's name must end with 'Controller'.")).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Controller name'), { target: { value: 'OrdersController' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect((sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request).toMatchObject({ scaffolder: 'apiControllerEmpty', name: 'OrdersController' });
    });

    it('Identity like Visual Studio\'s dialog: layout and Override all files first, then every file in one filtered list, then the DbContext, provider, user class', () => {
        const { sent, receive } = renderWizard();
        choose('Identity');
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Add Identity');
        expect(screen.queryByLabelText('Model class')).toBeNull();
        const order = ['layout', 'override-all', 'identity-filter', 'context', 'new-context', 'provider', 'user-class', 'overwrite']
            .map(id => document.getElementById(id));
        expect(order.every(Boolean)).toBe(true);
        for (let i = 1; i < order.length; i++) {
            expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        expect(screen.getByText('Leave empty if it is set in a Razor _viewstart file')).toBeInTheDocument();
        // all 34 files in one list, each checkbox inside its label, before the text
        const list = screen.getByRole('list', { name: 'Files to override' });
        const labels = within(list).getAllByRole('checkbox').map(box => box.closest('label')!);
        expect(labels).toHaveLength(IDENTITY_FILES.length);
        expect(labels.every(label => label.firstElementChild?.tagName === 'INPUT')).toBe(true);
        fireEvent.change(screen.getByLabelText('Filter files'), { target: { value: 'manage.e' } });
        expect(within(list).getAllByRole('checkbox').map(box => box.closest('label')!.textContent)).toEqual(['Account.Manage.Email', 'Account.Manage.EnableAuthenticator', 'Account.Manage.ExternalLogins']);
        fireEvent.change(screen.getByLabelText('Filter files'), { target: { value: '' } });

        expect(screen.getByLabelText('New DbContext name')).toHaveValue('Shop.Web.Data.ShopWebContext');
        expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
        fireEvent.click(screen.getByLabelText('Account.Login'));
        fireEvent.click(screen.getByLabelText('Account.Register'));
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect((sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request).toMatchObject({
            scaffolder: 'identity', dbContext: 'Shop.Web.Data.ShopWebContext', newDbContext: true, identityFiles: ['Account.Login', 'Account.Register'],
        });
        receive({ type: 'busy', busy: false });
        // Override all files: the list stays, greyed out, as in Visual Studio
        fireEvent.click(screen.getByLabelText('Override all files'));
        expect(screen.getByLabelText('Account.Login')).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect((sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request).toMatchObject({ identityFiles: [] });
    });

    it('Identity on a project without Razor Pages says what to add', () => {
        renderWizard({ ...init, usesRazorPages: false });
        choose('Identity');
        expect(screen.getByText(/AddRazorPages\(\)/)).toBeInTheDocument();
        expect(screen.getByText(/MapRazorPages\(\)/)).toBeInTheDocument();
    });

    const created = (sent: ScaffoldWizardRequest[]) => (sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request;

    it('only the scaffolders the extension offers for the project', () => {
        renderWizard({ ...init, scaffolders: SCAFFOLDERS.filter(s => !s.requires) });
        expect(scaffolderNames()).not.toContain('Razor View');
        expect(scaffolderNames()).not.toContain('Razor Component');
        expect(scaffolderNames()).toContain('API with read/write endpoints');
    });

    it('Razor View like Visual Studio\'s dialog: name, template, model, an optional DbContext, then the options; the name follows the template', () => {
        const { sent } = renderWizard();
        choose('Razor View');
        const order = ['name', 'template', 'model', 'context', 'partial', 'scripts', 'use-layout', 'layout'].map(id => document.getElementById(id));
        expect(order.every(Boolean)).toBe(true);
        for (let i = 1; i < order.length; i++) {
            expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        expect(screen.getByLabelText('View name')).toHaveValue('Create');
        fireEvent.click(screen.getByLabelText('Template'));
        fireEvent.click(screen.getByRole('option', { name: 'List' }));
        expect(screen.getByLabelText('View name')).toHaveValue('Index');
        expect(screen.queryByLabelText('New DbContext name')).toBeNull();
        fireEvent.click(screen.getByLabelText('Create as a partial view'));
        expect(screen.getByLabelText('Use a layout page')).toBeDisabled();
        expect(screen.getByLabelText('Layout page')).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toEqual({ scaffolder: 'razorView', name: 'Index', template: 'List', model: 'Shop.Web.Category', partialView: true, referenceScripts: true, useLayout: true, layout: '' });
    });

    it('Razor View with a DbContext passes it with the project\'s provider', () => {
        const { sent } = renderWizard();
        choose('Razor View');
        fireEvent.click(screen.getByLabelText('DbContext class'));
        fireEvent.click(screen.getByRole('option', { name: 'ShopContext (Shop.Web)' }));
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toMatchObject({ dbContext: 'Shop.Web.ShopContext', provider: 'sqlite' });
    });

    it('Razor View - Empty: name and the layout options, no model or script libraries', () => {
        const { sent } = renderWizard();
        choose('Razor View - Empty');
        expect(screen.queryByLabelText('Model class')).toBeNull();
        expect(screen.queryByLabelText('Reference script libraries')).toBeNull();
        fireEvent.change(screen.getByLabelText('View name'), { target: { value: 'About' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toEqual({ scaffolder: 'razorViewEmpty', name: 'About', partialView: false, referenceScripts: false, useLayout: true, layout: '' });
    });

    it('API with read/write endpoints: model, endpoint class following it, Enable OpenAPI (on)', () => {
        const { sent } = renderWizard();
        choose('API with read/write endpoints');
        expect(screen.getByLabelText('Endpoint class')).toHaveValue('CategoryEndpoints');
        fireEvent.click(screen.getByLabelText('Model class'));
        fireEvent.click(screen.getByRole('option', { name: 'Product (Shop.Web)' }));
        expect(screen.getByLabelText('Endpoint class')).toHaveValue('ProductEndpoints');
        expect(screen.getByLabelText('Enable OpenAPI')).toBeChecked();
        expect(screen.queryByLabelText('DbContext class')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toEqual({ scaffolder: 'minimalApi', name: 'ProductEndpoints', model: 'Shop.Web.Product', openApi: true });
    });

    it('API with read/write endpoints, using Entity Framework: also the DbContext and provider', () => {
        const { sent } = renderWizard();
        choose('API with read/write endpoints, using Entity Framework');
        fireEvent.click(screen.getByLabelText('Enable OpenAPI'));
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toMatchObject({ scaffolder: 'minimalApiEf', name: 'CategoryEndpoints', model: 'Shop.Web.Category', dbContext: 'Shop.Web.ShopContext', provider: 'sqlite', openApi: false });
    });

    it('Razor Components using Entity Framework (CRUD): template (CRUD first), model, DbContext; Razor Component: a name starting uppercase', () => {
        const { sent, receive } = renderWizard();
        choose('Razor Components using Entity Framework (CRUD)');
        expect(screen.getByLabelText('Template')).toHaveTextContent('CRUD');
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toMatchObject({ scaffolder: 'razorComponentsEf', template: 'CRUD', model: 'Shop.Web.Category', dbContext: 'Shop.Web.ShopContext' });
        receive({ type: 'busy', busy: false });
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        choose('Razor Component');
        fireEvent.change(screen.getByLabelText('Component name'), { target: { value: 'banner' } });
        expect(screen.getByText("A component's name must start with an uppercase letter.")).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Component name'), { target: { value: 'Banner' } });
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect(created(sent)).toEqual({ scaffolder: 'razorComponentEmpty', name: 'Banner' });
    });

    it('busy while it runs, the error of a failed run, Back to the list', () => {
        const { sent, receive } = renderWizard();
        choose('MVC Controller - Empty');
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        receive({ type: 'busy', busy: true });
        expect(screen.getByRole('button', { name: 'Adding...' })).toBeDisabled();
        receive({ type: 'error', message: 'Scaffolding failed: boom' });
        receive({ type: 'busy', busy: false });
        expect(screen.getByRole('alert')).toHaveTextContent('Scaffolding failed: boom');
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(scaffolderNames()).toHaveLength(SCAFFOLDERS.length);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(sent.pop()).toEqual({ type: 'cancel' });
    });
});

describe('the contract with ScaffoldWizardPanel', () => {
    requestContract(scaffoldWizardRequests, {
        ready: { type: 'ready' },
        create: { type: 'create', request: { scaffolder: SCAFFOLDERS[0].id, name: 'OrdersController' } },
        cancel: { type: 'cancel' },
    });
    pageContract<ScaffoldWizardMessage>({
        init: { type: 'init', payload: init },
        busy: { type: 'busy', busy: true },
        error: { type: 'error', message: 'The model is missing.' },
    }, () => { renderWizard(); });
});
