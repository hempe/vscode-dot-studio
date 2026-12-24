import { EfFormMemory, FormDefaultsInput, formDefaults, rememberForm } from '../../../../services/entityFramework/efFormMemory';
import { EMPTY_VALUES } from '../../../../types/commands/efForm';

const input = (over: Partial<FormDefaultsInput> = {}): FormDefaultsInput => ({
    command: 'addMigration',
    project: '/w/Data/Data.csproj',
    tools: ['core'],
    memory: {},
    startupGuess: '/w/Web/Web.csproj',
    startupChoices: ['/w/Web/Web.csproj', '/w/Api/Api.csproj'],
    bundleOutput: '/w/efbundle',
    ...over,
});

describe('formDefaults: what the form starts with', () => {
    it('the first time: the clicked project, the best guess of a startup project, the tool\'s defaults', () => {
        expect(formDefaults(input())).toEqual({ ...EMPTY_VALUES, project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj' });
        expect(formDefaults(input({ command: 'optimizeDbContext' })).outputDir).toBe('CompiledModels');
        expect(formDefaults(input({ command: 'bundleMigrations' })).output).toBe('/w/efbundle');
        expect(formDefaults(input({ command: 'generateScript' })).from).toBe('0');
        expect(formDefaults(input({ tools: ['ef6'] }))).toMatchObject({ tool: 'ef6', connectionProvider: 'System.Data.SqlClient' });
        expect(formDefaults(input({ tools: ['core', 'ef6'] })).tool).toBe('core');
    });

    it('the startup project used last in the solution, while it is still one of the choices', () => {
        expect(formDefaults(input({ memory: { startupProject: '/w/Api/Api.csproj' } })).startupProject).toBe('/w/Api/Api.csproj');
        expect(formDefaults(input({ memory: { startupProject: '/w/Gone/Gone.csproj' } })).startupProject).toBe('/w/Web/Web.csproj');
    });

    it('the tool and the DbContext used last for the project', () => {
        const memory: EfFormMemory = { tools: { '/w/Data/Data.csproj': 'ef6' }, contexts: { 'ef6|/w/Data/Data.csproj': 'Shop.Migrations.Configuration', 'core|/w/Data/Data.csproj': 'Shop.ShopContext' } };
        expect(formDefaults(input({ tools: ['core', 'ef6'], memory }))).toMatchObject({ tool: 'ef6', context: 'Shop.Migrations.Configuration' });
        // a tool the project no longer has is not taken
        expect(formDefaults(input({ tools: ['core'], memory }))).toMatchObject({ tool: 'core', context: 'Shop.ShopContext' });
    });

    it('the remembered fields of the command, and the connection string kept on this machine', () => {
        const memory: EfFormMemory = { commands: { addMigration: { outputDir: 'Data/Migrations', namespace: 'Shop.Migrations' }, bundleMigrations: { runtime: 'win-x64', selfContained: true, output: 'C:\\out\\efbundle.exe' } } };
        expect(formDefaults(input({ memory }))).toMatchObject({ outputDir: 'Data/Migrations', namespace: 'Shop.Migrations' });
        expect(formDefaults(input({ command: 'bundleMigrations', memory }))).toMatchObject({ runtime: 'win-x64', selfContained: true, output: 'C:\\out\\efbundle.exe' });
        expect(formDefaults(input({ command: 'updateDatabase', connection: { connection: 'Data Source=x.db', provider: 'p' } }))).toMatchObject({ connection: 'Data Source=x.db', connectionProvider: 'p' });
    });
});

describe('rememberForm: what Run keeps for next time', () => {
    const values = { ...EMPTY_VALUES, project: '/w/Data/Data.csproj', startupProject: '/w/Api/Api.csproj', context: 'Shop.ShopContext', name: 'AddOrders', outputDir: 'Db', namespace: 'Shop.Db', force: true, target: '0' };

    it('the startup project, the tool and context of the project, the command\'s choices', () => {
        expect(rememberForm({}, 'addMigration', values)).toEqual({
            startupProject: '/w/Api/Api.csproj',
            tools: { '/w/Data/Data.csproj': 'core' },
            contexts: { 'core|/w/Data/Data.csproj': 'Shop.ShopContext' },
            commands: { addMigration: { outputDir: 'Db', namespace: 'Shop.Db' } },
        });
    });

    it('not the name, the target migration or Force (one-off, and dangerous to find prefilled); keeps what other commands remembered', () => {
        const before: EfFormMemory = { commands: { optimizeDbContext: { outputDir: 'Compiled' } }, tools: { '/w/Other/Other.csproj': 'ef6' } };
        const after = rememberForm(before, 'updateDatabase', values);
        expect(after.commands).toEqual({ optimizeDbContext: { outputDir: 'Compiled' }, updateDatabase: {} });
        expect(after.tools).toEqual({ '/w/Other/Other.csproj': 'ef6', '/w/Data/Data.csproj': 'core' });
        expect(JSON.stringify(after)).not.toContain('AddOrders');
        expect(before.tools).toEqual({ '/w/Other/Other.csproj': 'ef6' });
    });

    it('no startup project when none was used (the project starts itself)', () => {
        expect(rememberForm({ startupProject: '/w/Api/Api.csproj' }, 'listMigrations', { ...values, startupProject: '' }).startupProject).toBe('/w/Api/Api.csproj');
    });
});
