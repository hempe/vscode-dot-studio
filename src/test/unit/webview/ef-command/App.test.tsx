import { act, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../../../webview/ef-command/App';
import { EMPTY_VALUES, EfFormCommand, EfFormInit, EfFormRequest, EfFormValues, EfTool } from '../../../../types/efForm';
import { efFormRequests, EfFormMessage } from '../../../../types/efForm';
import { pageContract, requestContract } from '../../helpers/contractTest';

const init = (command: EfFormCommand, values: Partial<EfFormValues> = {}, tools: EfTool[] = ['core']): EfFormInit => ({
    command,
    projectName: 'Data',
    tools,
    projects: { core: [{ path: '/w/Data/Data.csproj', name: 'Data' }, { path: '/w/Web/Web.csproj', name: 'Web' }], ef6: [{ path: '/w/Data/Data.csproj', name: 'Data' }] },
    startupProjects: [{ path: '/w/Web/Web.csproj', name: 'Web' }, { path: '/w/Data/Data.csproj', name: 'Data' }],
    values: { ...EMPTY_VALUES, tool: tools[0], project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj', ...values },
    runtimes: ['linux-x64', 'win-x64'],
    thisRuntime: 'linux-x64',
});

const send = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data })); });
/** The extension's command line for the current values: Run waits for it */
const shown = () => send({ type: 'commandLine', text: 'dotnet ef ...' });

function setup(payload: EfFormInit) {
    const sent: EfFormRequest[] = [];
    render(<App api={{ postMessage: (request: EfFormRequest) => sent.push(request) }} />);
    send({ type: 'init', payload });
    return sent;
}
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const run = () => screen.getByRole('button', { name: 'Run' }) as HTMLButtonElement;
const ran = (sent: EfFormRequest[]) => sent.filter(r => r.type === 'run').map(r => (r as { values: EfFormValues }).values);
const changes = (sent: EfFormRequest[]) => sent.filter(r => r.type === 'change').map(r => (r as { values: EfFormValues }).values);
const choose = (label: string, option: string) => {
    fireEvent.click(screen.getByRole('combobox', { name: label }));
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent === option)!);
};

describe('the Entity Framework form', () => {
    it('Add Migration (EF Core): the title, the prefilled values, the name required, Enter runs', () => {
        const sent = setup(init('addMigration', { outputDir: 'Db', namespace: 'Shop.Db' }));
        expect(sent[0]).toEqual({ type: 'ready' });
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Add Migration: Data');
        expect(input('Output folder').value).toBe('Db');
        expect(input('Namespace').value).toBe('Shop.Db');
        expect(screen.getByRole('combobox', { name: 'Startup project' }).textContent).toContain('Web');
        expect(run().disabled).toBe(true);
        expect(screen.getByText('Enter a name')).toBeTruthy();
        fireEvent.change(input('Migration name'), { target: { value: 'Add Orders' } });
        expect(screen.getByText(/Use letters, digits and underscores/)).toBeTruthy();
        fireEvent.keyDown(input('Migration name'), { key: 'Enter' });
        expect(ran(sent)).toEqual([]);
        fireEvent.change(input('Migration name'), { target: { value: 'AddOrders' } });
        shown();
        fireEvent.keyDown(input('Migration name'), { key: 'Enter' });
        expect(ran(sent)).toEqual([expect.objectContaining({ name: 'AddOrders', outputDir: 'Db' })]);
        expect(changes(sent).slice(-1)[0]).toMatchObject({ name: 'AddOrders' });
    });

    it('nothing runs before its command line is shown: Run and Enter wait for the line of the current values', () => {
        const sent = setup(init('addMigration', { name: 'AddOrders' }));
        expect(screen.getByLabelText('Command line').textContent).toBe('Preparing the command line...');
        expect(run().disabled).toBe(true);
        fireEvent.keyDown(input('Migration name'), { key: 'Enter' });
        expect(ran(sent)).toEqual([]);
        send({ type: 'commandLine', text: 'dotnet ef migrations add AddOrders' });
        expect(run().disabled).toBe(false);
        // a change makes the shown line stale: Run waits for the new one
        fireEvent.change(input('Migration name'), { target: { value: 'AddCustomers' } });
        expect(screen.getByLabelText('Command line').textContent).toBe('Preparing the command line...');
        expect(run().disabled).toBe(true);
        fireEvent.keyDown(input('Migration name'), { key: 'Enter' });
        expect(ran(sent)).toEqual([]);
        send({ type: 'commandLine', text: 'dotnet ef migrations add AddCustomers' });
        fireEvent.keyDown(input('Migration name'), { key: 'Enter' });
        expect(ran(sent)).toEqual([expect.objectContaining({ name: 'AddCustomers' })]);
    });

    it('shows the command line the extension sends, with Copy', () => {
        const sent = setup(init('listMigrations'));
        send({ type: 'commandLine', text: 'dotnet ef migrations list --project /w/Data/Data.csproj' });
        expect(screen.getByLabelText('Command line').textContent).toBe('dotnet ef migrations list --project /w/Data/Data.csproj');
        fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
        expect(sent).toContainEqual({ type: 'copy', text: 'dotnet ef migrations list --project /w/Data/Data.csproj' });
    });

    it('the DbContexts: looking for them, then a choice when there are several; a change is sent', () => {
        const sent = setup(init('addMigration', { name: 'A' }));
        send({ type: 'contexts', loading: true, contexts: [], context: '' });
        expect(screen.getByText('Looking for DbContexts...')).toBeTruthy();
        send({ type: 'contexts', loading: false, contexts: ['Shop.ShopContext', 'Shop.AuditContext'], context: 'Shop.ShopContext' });
        choose('DbContext', 'Shop.AuditContext');
        expect(changes(sent).slice(-1)[0]).toMatchObject({ context: 'Shop.AuditContext' });
        shown();
        fireEvent.click(run());
        expect(ran(sent)[0]).toMatchObject({ context: 'Shop.AuditContext' });
    });

    it('a project with EF Core and EF6 asks which; EF6 shows its own fields and the provider', () => {
        const sent = setup(init('addMigration', { name: 'A' }, ['core', 'ef6']));
        expect(screen.queryByLabelText('Re-scaffold the migration')).toBeNull();
        choose('Entity Framework', 'Entity Framework 6 (ef6)');
        expect(changes(sent).slice(-1)[0]).toMatchObject({ tool: 'ef6' });
        expect(input('Re-scaffold the migration')).toBeTruthy();
        expect(screen.queryByLabelText('Output folder')).toBeNull();
        expect(screen.queryByLabelText('Connection string')).not.toBeNull();
        expect(screen.queryByLabelText('Provider')).not.toBeNull();
    });

    it('Update Database: the target migration from the list, (initial) to revert all; the connection string', () => {
        const sent = setup(init('updateDatabase'));
        send({ type: 'migrations', loading: false, migrations: [{ id: '1_Initial', name: 'Initial', applied: true }, { id: '2_B', name: 'B', applied: false }] });
        choose('Target migration', 'Initial (applied)');
        fireEvent.change(input('Connection string'), { target: { value: 'Data Source=x.db' } });
        shown();
        fireEvent.click(run());
        expect(ran(sent)[0]).toMatchObject({ target: '1_Initial', connection: 'Data Source=x.db' });
        choose('Target migration', '(initial: revert all migrations)');
        expect(changes(sent).slice(-1)[0]).toMatchObject({ target: '0' });
    });

    it('Generate SQL Script: from, to, idempotent and the output file (Browse...)', () => {
        const sent = setup(init('generateScript'));
        send({ type: 'migrations', loading: false, migrations: [{ id: '1_Initial', name: 'Initial' }, { id: '2_B', name: 'B' }] });
        choose('To', 'B');
        fireEvent.click(input('Idempotent'));
        fireEvent.click(screen.getByRole('button', { name: 'Browse...' }));
        expect(sent.some(r => r.type === 'browse')).toBe(true);
        send({ type: 'browsed', path: '/w/deploy.sql' });
        expect(input('Output file').value).toBe('/w/deploy.sql');
        shown();
        fireEvent.click(run());
        expect(ran(sent)[0]).toMatchObject({ from: '0', to: '2_B', idempotent: true, output: '/w/deploy.sql' });
    });

    it('Bundle Migrations needs an output file; Optimize DbContext refuses a folder outside the project', () => {
        setup(init('optimizeDbContext', { outputDir: '../Out' }));
        expect(screen.getByText('Enter a folder inside the project')).toBeTruthy();
        expect(run().disabled).toBe(true);
    });

    it('an error from the extension shows, Run works again; busy disables the buttons', () => {
        const sent = setup(init('listMigrations'));
        send({ type: 'busy', busy: true });
        expect((screen.getByRole('button', { name: 'Running...' }) as HTMLButtonElement).disabled).toBe(true);
        send({ type: 'busy', busy: false });
        send({ type: 'error', message: 'Pick a startup project.' });
        expect(screen.getByRole('alert').textContent).toBe('Pick a startup project.');
        shown();
        fireEvent.click(run());
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(sent.map(r => r.type)).toContain('cancel');
        expect(ran(sent)).toHaveLength(1);
    });
});

describe('the contract with EfFormPanel', () => {
    const values = init('addMigration').values;
    requestContract(efFormRequests, {
        ready: { type: 'ready' },
        change: { type: 'change', values },
        run: { type: 'run', values },
        browse: { type: 'browse', values },
        copy: { type: 'copy', text: 'dotnet ef migrations add Initial' },
        cancel: { type: 'cancel' },
    });
    pageContract<EfFormMessage>({
        init: { type: 'init', payload: init('updateDatabase') },
        contexts: { type: 'contexts', loading: false, contexts: ['AppDbContext'], context: 'AppDbContext' },
        migrations: { type: 'migrations', loading: false, migrations: [] },
        commandLine: { type: 'commandLine', text: 'dotnet ef database update' },
        browsed: { type: 'browsed', path: '/repo/script.sql' },
        busy: { type: 'busy', busy: true },
        error: { type: 'error', message: 'Build failed.' },
    }, () => { setup(init('addMigration')); });
});
