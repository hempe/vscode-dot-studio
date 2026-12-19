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
        tools: {
            isInstalled: async () => true,
            installLocal: async (id, dir) => { events.push(`install tool ${id} in ${dir}`); return { code: 0, output: 'installed' }; },
        },
        repositoryDir: () => '/w',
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
        open: async file => { events.push(`open ${file}`); },
        refresh: async () => { events.push('refresh'); },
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
        expect(events[2]).toBe(`dotnet aspnet-codegenerator -p ${project} controller -name ProductsController -m Shop.Web.Product -dc Shop.Web.ShopContext -dbProvider sqlite -outDir Controllers -scripts -udl`);
        expect(events.slice(3)).toEqual(['refresh', `open ${path.join(controllers, 'ProductsController.cs')}`]);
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

    it('no generator: asks, installs it into the repository\'s tool manifest; declined: cancelled', async () => {
        const installedDeps = fakeDeps({ tools: { isInstalled: async () => false, installLocal: async (id, dir) => { installedDeps.events.push(`install ${id} ${dir}`); return { code: 0, output: '' }; } } });
        await runScaffold(project, controllers, efRequest, installedDeps.deps);
        expect(installedDeps.events[0]).toMatch(/^ask Scaffolding needs the dotnet-aspnet-codegenerator tool\. \| Install it into the repository's tool manifest .* \| Install$/);
        expect(installedDeps.events[1]).toBe('install dotnet-aspnet-codegenerator /w');

        const declined = fakeDeps({ tools: { isInstalled: async () => false, installLocal: async () => ({ code: 0, output: '' }) }, ask: async () => false });
        expect(await runScaffold(project, controllers, efRequest, declined.deps)).toEqual({ kind: 'cancelled' });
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

describe('relativeFolder', () => {
    it('the folder relative to the project with /', () => {
        expect(relativeFolder(project, path.join('/w', 'Shop.Web', 'Pages', 'Products'))).toBe('Pages/Products');
        expect(relativeFolder(project, path.join('/w', 'Shop.Web'))).toBe('');
    });
});
