import * as path from 'path';
import { ScaffoldDeps, relativeFolder, runScaffold } from '../../../../services/scaffolding/scaffoldService';
import { ScaffoldRequest } from '../../../../types/scaffolding';

const project = path.join('/w', 'Shop.Web', 'Shop.Web.csproj');
const controllers = path.join('/w', 'Shop.Web', 'Controllers');

const efRequest: ScaffoldRequest = {
    scaffolder: 'mvcControllerEf', name: 'ProductsController', model: 'Shop.Web.Product', dbContext: 'Shop.Web.ShopContext', provider: 'sqlite',
    generateViews: true, referenceScripts: true, useLayout: true, layout: '',
};

function fakeDeps(overrides: Partial<ScaffoldDeps> = {}) {
    const events: string[] = [];
    const deps: ScaffoldDeps = {
        ensureTool: async () => true,
        namespaceOf: async (_project, folder) => folder.endsWith('Controllers') ? 'Shop.Web.Controllers' : 'Shop.Web',
        ask: async (message, detail, button) => { events.push(`ask ${message} | ${detail} | ${button}`); return true; },
        progress: (_title, task) => task(),
        projectPackages: async () => [{ id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.16' }],
        referencedProjectPackages: async () => [],
        framework: async () => 'net10.0',
        versions: async id => id.startsWith('Microsoft.VisualStudio') ? ['10.0.2', '10.0.3', '11.0.0-preview.1'] : ['10.0.16', '10.0.20'],
        installPackages: async (_project, packages) => { events.push(`packages ${packages.map(p => `${p.id}@${p.version}`).join(', ')}`); return packages.map(() => ({ success: true, message: 'ok' })); },
        dotnet: async args => { events.push(`dotnet ${args.join(' ')}`); return { code: 0, output: 'Added Controller' }; },
        log: () => undefined,
        exists: file => file.endsWith('ProductsController.cs') && events.some(e => e.startsWith('dotnet')),
        readText: () => undefined,
        writeText: async () => undefined,
        move: async () => undefined,
        open: async file => { events.push(`open ${file}`); },
        refresh: async () => { events.push('refresh'); },
        unregisteredIdentityContext: async () => undefined,
        ...overrides,
    };
    return { deps, events };
}

describe('runScaffold', () => {
    it('asks before adding the missing packages (CodeGeneration.Design of the framework, EF Tools of the project\'s EF version), then generates into the folder and opens the controller', async () => {
        const { deps, events } = fakeDeps();
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({ kind: 'done' });
        expect(events[0]).toBe('ask Scaffolding adds these packages to Shop.Web: | Microsoft.VisualStudio.Web.CodeGeneration.Design 10.0.3\nMicrosoft.EntityFrameworkCore.Tools 10.0.16 | Add Packages');
        expect(events[1]).toBe('packages Microsoft.VisualStudio.Web.CodeGeneration.Design@10.0.3, Microsoft.EntityFrameworkCore.Tools@10.0.16');
        expect(events[2]).toBe(`dotnet aspnet-codegenerator -p ${project} controller -name ProductsController -m Shop.Web.Product -dc Shop.Web.ShopContext -dbProvider sqlite -outDir Controllers -namespace Shop.Web.Controllers -scripts -udl`);
        expect(events.slice(3)).toEqual(['refresh', `open ${path.join(controllers, 'ProductsController.cs')}`]);
    });

    it('an empty controller on the project node: into the project folder with the root namespace', async () => {
        const { deps, events } = fakeDeps({ exists: () => false });
        await runScaffold(project, path.dirname(project), { scaffolder: 'apiControllerEmpty', name: 'ValuesController' }, deps);
        expect(events.find(e => e.startsWith('dotnet'))).toBe(`dotnet aspnet-codegenerator -p ${project} controller -api -name ValuesController -namespace Shop.Web`);
    });

    it('packages already there: no question', async () => {
        const { deps, events } = fakeDeps({
            projectPackages: async () => ['Microsoft.VisualStudio.Web.CodeGeneration.Design', 'Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.Sqlite']
                .map(id => ({ id, version: '10.0.3' })),
        });
        await runScaffold(project, controllers, efRequest, deps);
        expect(events.some(e => e.startsWith('ask'))).toBe(false);
    });

    it('the provider of a referenced project counts', async () => {
        const { deps, events } = fakeDeps({
            projectPackages: async () => [],
            referencedProjectPackages: async () => [{ id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.16' }],
        });
        await runScaffold(project, controllers, efRequest, deps);
        expect(events.find(e => e.startsWith('packages'))).toBe('packages Microsoft.VisualStudio.Web.CodeGeneration.Design@10.0.3, Microsoft.EntityFrameworkCore.Tools@10.0.16');
    });

    it('declined packages: cancelled, nothing generated', async () => {
        const { deps, events } = fakeDeps({ ask: async () => false });
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({ kind: 'cancelled' });
        expect(events).toEqual([]);
    });

    it('a failed package install keeps the wizard open with the reason', async () => {
        const { deps, events } = fakeDeps({ installPackages: async () => [{ success: false, message: 'NU1101: Unable to find package' }] });
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({ kind: 'error', message: 'Adding the packages failed: NU1101: Unable to find package' });
        expect(events.some(e => e.startsWith('dotnet'))).toBe(false);
    });

    it('the generator first (the shared .NET tools offer); not there and not installed: cancelled, nothing else', async () => {
        const asked: string[] = [];
        const { deps, events } = fakeDeps({ ensureTool: async dir => { asked.push(dir); return false; } });
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({ kind: 'cancelled' });
        expect(asked).toEqual([path.dirname(project)]);
        expect(events).toEqual([]);
    });

    it('the generator\'s failure (exit code 0 with a stack trace) is an error with its message', async () => {
        const { deps, events } = fakeDeps({
            dotnet: async () => ({ code: 0, output: 'Running the generator...\nA model named Nope was not found.\n   at Microsoft.VisualStudio.Web.CodeGeneration.ActionInvoker.Execute()\n' }),
        });
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({ kind: 'error', message: 'Scaffolding failed: A model named Nope was not found.' });
        expect(events).not.toContain('refresh');
    });

    it('checks the request first: the name, the model, the DbContext, an existing file', async () => {
        const { deps } = fakeDeps({ exists: () => true });
        expect(await runScaffold(project, controllers, { ...efRequest, name: 'Products' }, deps)).toEqual({ kind: 'error', message: "A controller's name must end with 'Controller'." });
        expect(await runScaffold(project, controllers, { ...efRequest, model: '' }, deps)).toEqual({ kind: 'error', message: 'Choose a model class.' });
        expect(await runScaffold(project, controllers, { ...efRequest, dbContext: ' ' }, deps)).toEqual({ kind: 'error', message: 'Choose a DbContext class or enter the name of a new one.' });
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({ kind: 'error', message: 'Controllers/ProductsController.cs exists already.' });
    });

    it('Identity: its packages, no model needed', async () => {
        const { deps, events } = fakeDeps({ projectPackages: async () => [] });
        await runScaffold(project, path.dirname(project), { scaffolder: 'identity', dbContext: 'Shop.Web.Data.IdentityContext', newDbContext: true, provider: 'sqlite', identityFiles: ['Account.Login'] }, deps);
        expect(events.find(e => e.startsWith('packages'))).toBe('packages Microsoft.VisualStudio.Web.CodeGeneration.Design@10.0.3, Microsoft.EntityFrameworkCore.Tools@10.0.20, '
            + 'Microsoft.EntityFrameworkCore.Sqlite@10.0.20, Microsoft.AspNetCore.Identity.UI@10.0.20, Microsoft.AspNetCore.Identity.EntityFrameworkCore@10.0.20');
        expect(events.find(e => e.startsWith('dotnet'))).toBe(`dotnet aspnet-codegenerator -p ${project} identity -dc Shop.Web.Data.IdentityContext -dbProvider sqlite -fi Account.Login`);
    });
});

describe('runScaffold after Identity left its DbContext unregistered (#151)', () => {
    const unregistered = { file: 'Program.cs', context: 'ShopWebContext', line: 'builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));' };
    const reason = 'Program.cs registers Identity with AddEntityFrameworkStores<ShopWebContext>() but does not register ShopWebContext '
        + "(Identity's scaffolder leaves this line out in a project that has AddDbContext lines). Microsoft's generator cannot start the app "
        + 'this way and fails for every Entity Framework scaffolder.';

    it('an Entity Framework scaffolder: says what is wrong and which line to add, before the generator, its tool or packages', async () => {
        const { deps, events } = fakeDeps({ unregisteredIdentityContext: async () => unregistered });
        let toolAsked = false;
        deps.ensureTool = async () => { toolAsked = true; return true; };
        expect(await runScaffold(project, controllers, efRequest, deps)).toEqual({
            kind: 'error',
            message: `${reason} Add this line to Program.cs before the Identity registration, then try again:\n\n${unregistered.line}`,
        });
        expect(events).toEqual([]);
        expect(toolAsked).toBe(false);
    });

    it('a new DbContext too; without a line: what to register', async () => {
        const { deps, events } = fakeDeps({ unregisteredIdentityContext: async () => ({ ...unregistered, line: undefined }) });
        expect(await runScaffold(project, controllers, { ...efRequest, dbContext: 'Shop.Web.Data.ShopPgContext', newDbContext: true, provider: 'postgres' }, deps)).toEqual({
            kind: 'error',
            message: `${reason} Register ShopWebContext in Program.cs with AddDbContext (its database provider and connection string) before the Identity registration, then try again.`,
        });
        expect(events).toEqual([]);
    });

    it('scaffolders that do not start the app (Identity again, an empty controller) run as before', async () => {
        const { deps, events } = fakeDeps({ unregisteredIdentityContext: async () => unregistered, exists: () => false });
        await runScaffold(project, controllers, { scaffolder: 'apiControllerEmpty', name: 'ValuesController' }, deps);
        await runScaffold(project, path.dirname(project), { scaffolder: 'identity', dbContext: 'Shop.Web.Data.ShopWebContext', provider: 'sqlite', identityFiles: ['Account.Register'] }, deps);
        expect(events.filter(e => e.startsWith('dotnet'))).toHaveLength(2);
    });
});

describe('runScaffold: the 1.7 scaffolders', () => {
    const blazorProject = path.join('/w', 'Shop.Blazor', 'Shop.Blazor.csproj');
    const blazorDir = path.dirname(blazorProject);
    const at = (...parts: string[]) => path.join(blazorDir, ...parts);
    const crud: ScaffoldRequest = { scaffolder: 'razorComponentsEf', template: 'CRUD', model: 'Shop.Blazor.Models.Movie', dbContext: 'Shop.Blazor.Data.Ctx', provider: 'sqlite' };
    const allPackages = async () => ['Microsoft.VisualStudio.Web.CodeGeneration.Design', 'Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.Sqlite',
        'Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter', 'Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore'].map(id => ({ id, version: '10.0.1' }));

    /** A file system: the generator writes the CRUD pages into Components/Pages/MoviePages and overwrites NotFound.razor */
    function blazorFs(initial: Record<string, string>) {
        const files = new Map(Object.entries(initial));
        const extra: Partial<ScaffoldDeps> = {
            exists: file => files.has(file),
            readText: file => files.get(file),
            writeText: async (file, text) => { files.set(file, text); },
            move: async (from, to) => { const text = files.get(from)!; files.delete(from); files.set(to, text); },
            dotnet: async args => {
                if (args.includes('blazor')) {
                    for (const page of ['Create', 'Delete', 'Details', 'Edit', 'Index']) {
                        files.set(at('Components', 'Pages', 'MoviePages', `${page}.razor`), `@page "/movies/${page}"`);
                    }
                    files.set(at('Components', 'Pages', 'NotFound.razor'), 'generated');
                }
                return { code: 0, output: 'Added Blazor Page' };
            },
        };
        return { files, extra };
    }

    it('Razor Components using EF: generated into Components/Pages, then moved into the clicked folder; the NotFound page the generator overwrites comes back', async () => {
        const { files, extra } = blazorFs({ [at('Components', 'Pages', 'NotFound.razor')]: 'mine' });
        const opened: string[] = [];
        const { deps } = fakeDeps({ projectPackages: allPackages, ...extra, open: async file => { opened.push(file); } });
        expect(await runScaffold(blazorProject, at('Components', 'Admin'), crud, deps)).toEqual({ kind: 'done' });
        expect([...files.keys()].filter(f => f.endsWith('.razor')).sort()).toEqual([
            ...['Create', 'Delete', 'Details', 'Edit', 'Index'].map(p => at('Components', 'Admin', 'MoviePages', `${p}.razor`)),
            at('Components', 'Pages', 'NotFound.razor'),
        ].sort());
        expect(files.get(at('Components', 'Pages', 'NotFound.razor'))).toBe('mine');
        expect(opened).toEqual([at('Components', 'Admin', 'MoviePages', 'Index.razor')]);
    });

    it('Razor Components using EF on Components/Pages: nothing to move; a NotFound page the generator adds stays', async () => {
        const { files, extra } = blazorFs({});
        const { deps } = fakeDeps({ projectPackages: allPackages, ...extra });
        expect(await runScaffold(blazorProject, at('Components', 'Pages'), crud, deps)).toEqual({ kind: 'done' });
        expect(files.has(at('Components', 'Pages', 'MoviePages', 'Index.razor'))).toBe(true);
        expect(files.get(at('Components', 'Pages', 'NotFound.razor'))).toBe('generated');
    });

    it('Razor Components using EF: a page there already (in the folder or where the generator writes) is not overwritten', async () => {
        const { extra } = blazorFs({ [at('Components', 'Pages', 'MoviePages', 'Edit.razor')]: 'mine' });
        const { deps, events } = fakeDeps({ projectPackages: allPackages, ...extra });
        expect(await runScaffold(blazorProject, at('Components', 'Admin'), crud, deps)).toEqual({ kind: 'error', message: 'Components/Pages/MoviePages/Edit.razor exists already.' });
        expect(events.some(e => e.startsWith('dotnet'))).toBe(false);
    });

    it('Razor Component (empty): dotnet new razorcomponent, without the code generator or packages', async () => {
        const ensured: string[] = [];
        const { deps, events } = fakeDeps({ exists: () => false, ensureTool: async dir => { ensured.push(dir); return true; }, projectPackages: async () => [] });
        expect(await runScaffold(blazorProject, at('Components', 'Shared'), { scaffolder: 'razorComponentEmpty', name: 'Banner' }, deps)).toEqual({ kind: 'done' });
        expect(ensured).toEqual([]);
        expect(events.filter(e => e.startsWith('ask') || e.startsWith('packages'))).toEqual([]);
        expect(events.find(e => e.startsWith('dotnet'))).toBe('dotnet new razorcomponent -n Banner -o Components/Shared');
    });

    it('API with read/write endpoints: asks for the OpenAPI package with the code generation one', async () => {
        const { deps, events } = fakeDeps({ projectPackages: async () => [], exists: () => false, versions: async () => ['10.0.3', '10.0.5'] });
        await runScaffold(project, path.join('/w', 'Shop.Web', 'Endpoints'), { scaffolder: 'minimalApi', name: 'ProductEndpoints', model: 'Shop.Web.Product', openApi: true }, deps);
        expect(events[0]).toBe('ask Scaffolding adds these packages to Shop.Web: | Microsoft.VisualStudio.Web.CodeGeneration.Design 10.0.5\nMicrosoft.AspNetCore.OpenApi 10.0.5 | Add Packages');
        expect(events.find(e => e.startsWith('dotnet'))).toBe(`dotnet aspnet-codegenerator -p ${project} minimalapi -e ProductEndpoints -m Shop.Web.Product -outDir Endpoints -namespace Shop.Web -o`);
    });

    it('API with read/write endpoints and Razor View need a model; the view\'s DbContext is optional', async () => {
        const { deps } = fakeDeps({ exists: () => false });
        expect(await runScaffold(project, controllers, { scaffolder: 'minimalApi', name: 'ProductEndpoints', model: '' }, deps)).toEqual({ kind: 'error', message: 'Choose a model class.' });
        expect(await runScaffold(project, controllers, { scaffolder: 'razorView', name: 'Index', template: 'List', model: '' }, deps)).toEqual({ kind: 'error', message: 'Choose a model class.' });
        expect(await runScaffold(project, controllers, { scaffolder: 'razorView', name: 'Index', template: 'List', model: 'Shop.Web.Product' }, deps)).toEqual({ kind: 'done' });
        expect(await runScaffold(project, controllers, { scaffolder: 'minimalApiEf', name: 'ProductEndpoints', model: 'Shop.Web.Product', dbContext: '' }, deps))
            .toEqual({ kind: 'error', message: 'Choose a DbContext class or enter the name of a new one.' });
    });
});

describe('relativeFolder', () => {
    it('the folder relative to the project with /', () => {
        expect(relativeFolder(project, path.join('/w', 'Shop.Web', 'Pages', 'Products'))).toBe('Pages/Products');
        expect(relativeFolder(project, path.join('/w', 'Shop.Web'))).toBe('');
    });
});
