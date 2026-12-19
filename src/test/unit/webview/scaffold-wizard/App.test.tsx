import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../../../webview/scaffold-wizard/App';
import { ScaffoldInit, ScaffoldWizardMessage, ScaffoldWizardRequest } from '../../../../types/scaffolding';
import { IDENTITY_FILES, SCAFFOLDERS } from '../../../../services/scaffolding/scaffolders';

const init: ScaffoldInit = {
    projectName: 'Shop.Web',
    folder: 'Controllers',
    scaffolders: SCAFFOLDERS,
    models: [{ fullName: 'Shop.Web.Category', name: 'Category' }, { fullName: 'Shop.Web.Product', name: 'Product' }],
    dbContexts: [{ fullName: 'Shop.Web.ShopContext', name: 'ShopContext' }],
    newDbContextName: 'Shop.Web.Data.ShopWebContext',
    provider: 'sqlite',
    identityFiles: IDENTITY_FILES,
};

function renderWizard() {
    const sent: ScaffoldWizardRequest[] = [];
    render(<App api={{ postMessage: message => sent.push(message) }} />);
    const receive = (message: ScaffoldWizardMessage) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: message })); });
    receive({ type: 'init', payload: init });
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

    it('lists the scaffolders, filtered by category, with the description of the selected one', () => {
        renderWizard();
        expect(scaffolderNames()).toHaveLength(9);
        fireEvent.click(screen.getByRole('tab', { name: 'Razor Pages' }));
        expect(scaffolderNames()).toEqual(['Razor Page - Empty', 'Razor Pages using Entity Framework (CRUD)']);
        fireEvent.click(screen.getByRole('option', { name: 'Razor Pages using Entity Framework (CRUD)' }));
        expect(screen.getByText(/Create, Delete, Details, Edit, Index/)).toBeInTheDocument();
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

    it('Identity: a new DbContext by default; override all files, or the chosen ones', () => {
        const { sent, receive } = renderWizard();
        choose('Identity');
        expect(screen.queryByLabelText('Model class')).toBeNull();
        expect(screen.getByLabelText('Override all files')).not.toBeChecked();
        expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
        fireEvent.click(screen.getByLabelText('Account.Login'));
        fireEvent.click(screen.getByLabelText('Account.Register'));
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect((sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request).toMatchObject({
            scaffolder: 'identity', dbContext: 'Shop.Web.Data.ShopWebContext', newDbContext: true, identityFiles: ['Account.Login', 'Account.Register'],
        });
        receive({ type: 'busy', busy: false }); // the host's answer: the wizard stays open (the question was cancelled)
        fireEvent.click(screen.getByLabelText('Override all files'));
        expect(screen.queryByLabelText('Account.Login')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Add' }));
        expect((sent.pop() as Extract<ScaffoldWizardRequest, { type: 'create' }>).request).toMatchObject({ identityFiles: [] });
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
        expect(scaffolderNames()).toHaveLength(9);
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(sent.pop()).toEqual({ type: 'cancel' });
    });
});
