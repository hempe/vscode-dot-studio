import {
    SCAFFOLDERS, availableScaffolders, blazorPagesFolder, blazorTemplateFiles, codegeneratorArgs, defaultName, generatedFiles, generatedMainFile,
    nameProblem, requiredPackages, scaffolder,
} from '../../../../services/scaffolding/scaffolders';
import { ScaffoldRequest } from '../../../../types/scaffolding';

// Visual Studio's Razor View, API with read/write endpoints and Razor Component scaffolders (roadmap 1.7, 3c)
const project = '/w/Shop.Web/Shop.Web.csproj';

describe('the 1.7 scaffolders', () => {
    it('are in the catalogue with Visual Studio\'s names, in its categories', () => {
        const added = SCAFFOLDERS.filter(s => ['razorViewEmpty', 'razorView', 'minimalApi', 'minimalApiEf', 'razorComponentEmpty', 'razorComponentsEf'].includes(s.id));
        expect(added.map(s => [s.category, s.name])).toEqual([
            ['MVC', 'Razor View - Empty'],
            ['MVC', 'Razor View'],
            ['API', 'API with read/write endpoints'],
            ['API', 'API with read/write endpoints, using Entity Framework'],
            ['Razor Component', 'Razor Component'],
            ['Razor Component', 'Razor Components using Entity Framework (CRUD)'],
        ]);
        expect(SCAFFOLDERS.map(s => s.category)).toEqual([...SCAFFOLDERS.map(s => s.category)].sort((a, b) =>
            ['MVC', 'API', 'Razor Pages', 'Razor Component', 'Identity'].indexOf(a) - ['MVC', 'API', 'Razor Pages', 'Razor Component', 'Identity'].indexOf(b)));
        expect(scaffolder('razorView').templates).toEqual(['Create', 'Delete', 'Details', 'Edit', 'List']);
        expect(scaffolder('razorComponentsEf').templates).toEqual(['CRUD', 'Create', 'Delete', 'Details', 'Edit', 'List']);
    });

    describe('availableScaffolders: only where Visual Studio offers them', () => {
        const ids = (features: { mvc: boolean; blazor: boolean }) => availableScaffolders(features).map(s => s.id);
        it('the Razor views in projects with MVC', () => {
            expect(ids({ mvc: false, blazor: false })).not.toContain('razorView');
            expect(ids({ mvc: false, blazor: false })).not.toContain('razorViewEmpty');
            expect(ids({ mvc: true, blazor: false })).toEqual(expect.arrayContaining(['razorView', 'razorViewEmpty']));
        });
        it('the Razor components in Blazor projects', () => {
            expect(ids({ mvc: true, blazor: false })).not.toContain('razorComponentEmpty');
            expect(ids({ mvc: true, blazor: false })).not.toContain('razorComponentsEf');
            expect(ids({ mvc: false, blazor: true })).toEqual(expect.arrayContaining(['razorComponentEmpty', 'razorComponentsEf']));
        });
        it('the minimal API endpoints and the nine others in every web project', () => {
            expect(ids({ mvc: false, blazor: false })).toEqual(['mvcControllerEmpty', 'mvcControllerActions', 'mvcControllerEf', 'apiControllerEmpty',
                'apiControllerActions', 'apiControllerEf', 'minimalApi', 'minimalApiEf', 'razorPageEmpty', 'razorPagesEf', 'identity']);
        });
    });

    describe('codegeneratorArgs', () => {
        const view = (request: Partial<ScaffoldRequest>): ScaffoldRequest => ({
            scaffolder: 'razorView', name: 'Details', template: 'Details', model: 'Shop.Web.Product', referenceScripts: true, useLayout: true, layout: '', ...request,
        });
        it('Razor View - Empty: the view generator\'s Empty template into the folder, the default layout', () => {
            expect(codegeneratorArgs({ scaffolder: 'razorViewEmpty', name: 'Index', useLayout: true, layout: '' }, project, 'Views/Home', 'Shop.Web.Views.Home')).toEqual([
                'aspnet-codegenerator', '-p', project, 'view', 'Index', 'Empty', '-outDir', 'Views/Home', '-udl',
            ]);
        });
        it('Razor View: template and model, scripts, layout; a view has no namespace (-namespace is the controller\'s)', () => {
            expect(codegeneratorArgs(view({}), project, 'Views/Products', 'Shop.Web.Views.Products')).toEqual([
                'aspnet-codegenerator', '-p', project, 'view', 'Details', 'Details', '-m', 'Shop.Web.Product', '-outDir', 'Views/Products', '-scripts', '-udl',
            ]);
            expect(codegeneratorArgs(view({ layout: '~/Views/Shared/_Admin.cshtml', referenceScripts: false }), project, '')).toEqual([
                'aspnet-codegenerator', '-p', project, 'view', 'Details', 'Details', '-m', 'Shop.Web.Product', '-l', '~/Views/Shared/_Admin.cshtml',
            ]);
            expect(codegeneratorArgs(view({ useLayout: false, referenceScripts: false }), project, '')).toEqual([
                'aspnet-codegenerator', '-p', project, 'view', 'Details', 'Details', '-m', 'Shop.Web.Product',
            ]);
        });
        it('Razor View: List is the generator\'s List; a DbContext when chosen, with its provider', () => {
            expect(codegeneratorArgs(view({ template: 'List', name: 'Index', dbContext: 'Shop.Web.ShopContext', provider: 'sqlite', referenceScripts: false }), project, 'Views/Products'))
                .toEqual(['aspnet-codegenerator', '-p', project, 'view', 'Index', 'List', '-m', 'Shop.Web.Product', '-dc', 'Shop.Web.ShopContext', '-dbProvider', 'sqlite',
                    '-outDir', 'Views/Products', '-udl']);
        });
        it('a partial view: -partial, no layout options (the generator ignores them)', () => {
            expect(codegeneratorArgs(view({ partialView: true, name: '_Row', layout: '~/x.cshtml' }), project, 'Views/Products')).toEqual([
                'aspnet-codegenerator', '-p', project, 'view', '_Row', 'Details', '-m', 'Shop.Web.Product', '-outDir', 'Views/Products', '-scripts', '-partial',
            ]);
            expect(codegeneratorArgs({ scaffolder: 'razorViewEmpty', name: '_Footer', partialView: true }, project, 'Views/Shared')).toEqual([
                'aspnet-codegenerator', '-p', project, 'view', '_Footer', 'Empty', '-outDir', 'Views/Shared', '-partial',
            ]);
        });
        it('API with read/write endpoints: the endpoints class, model, folder, namespace, OpenAPI', () => {
            expect(codegeneratorArgs({ scaffolder: 'minimalApi', name: 'ProductEndpoints', model: 'Shop.Web.Product', openApi: true }, project, 'Endpoints', 'Shop.Web.Endpoints')).toEqual([
                'aspnet-codegenerator', '-p', project, 'minimalapi', '-e', 'ProductEndpoints', '-m', 'Shop.Web.Product', '-outDir', 'Endpoints', '-namespace', 'Shop.Web.Endpoints', '-o',
            ]);
            expect(codegeneratorArgs({ scaffolder: 'minimalApi', name: 'ProductEndpoints', model: 'Shop.Web.Product', openApi: false }, project, '', 'Shop.Web')).toEqual([
                'aspnet-codegenerator', '-p', project, 'minimalapi', '-e', 'ProductEndpoints', '-m', 'Shop.Web.Product', '-namespace', 'Shop.Web',
            ]);
        });
        it('API with read/write endpoints, using Entity Framework: the DbContext and its provider too', () => {
            expect(codegeneratorArgs({ scaffolder: 'minimalApiEf', name: 'AuditEndpoints', model: 'Shop.Web.AuditEntry', dbContext: 'Shop.Web.AuditContext', provider: 'sqlite', openApi: true },
                project, 'Api', 'Shop.Web.Api')).toEqual([
                'aspnet-codegenerator', '-p', project, 'minimalapi', '-e', 'AuditEndpoints', '-m', 'Shop.Web.AuditEntry', '-dc', 'Shop.Web.AuditContext', '-dbProvider', 'sqlite',
                '-outDir', 'Api', '-namespace', 'Shop.Web.Api', '-o',
            ]);
        });
        it('Razor Components using Entity Framework: the template (List is the generator\'s Index), no -outDir (the generator ignores it), no namespace', () => {
            const request: ScaffoldRequest = { scaffolder: 'razorComponentsEf', template: 'CRUD', model: 'Shop.Blazor.Models.Movie', dbContext: 'Shop.Blazor.Data.Ctx', provider: 'sqlite' };
            expect(codegeneratorArgs(request, project, 'Components/Admin', 'Shop.Blazor.Components.Admin')).toEqual([
                'aspnet-codegenerator', '-p', project, 'blazor', 'CRUD', '-m', 'Shop.Blazor.Models.Movie', '-dc', 'Shop.Blazor.Data.Ctx', '-dbProvider', 'sqlite',
            ]);
            expect(codegeneratorArgs({ ...request, template: 'List' }, project, '')[4]).toBe('Index');
            expect(codegeneratorArgs({ ...request, template: 'Edit' }, project, '')[4]).toBe('Edit');
        });
        it('Razor Component (empty): dotnet new razorcomponent into the folder, not the code generator', () => {
            expect(codegeneratorArgs({ scaffolder: 'razorComponentEmpty', name: 'Banner' }, project, 'Components/Shared', 'X')).toEqual([
                'new', 'razorcomponent', '-n', 'Banner', '-o', 'Components/Shared',
            ]);
            expect(codegeneratorArgs({ scaffolder: 'razorComponentEmpty', name: 'Banner' }, project, '')).toEqual(['new', 'razorcomponent', '-n', 'Banner', '-o', '.']);
        });
    });

    describe('requiredPackages', () => {
        const design = 'Microsoft.VisualStudio.Web.CodeGeneration.Design';
        it('Razor views: the code generation package; with a DbContext also EF Tools and the provider', () => {
            expect(requiredPackages({ scaffolder: 'razorViewEmpty', name: 'Index' })).toEqual([design]);
            expect(requiredPackages({ scaffolder: 'razorView', name: 'Index', model: 'M' })).toEqual([design]);
            expect(requiredPackages({ scaffolder: 'razorView', name: 'Index', model: 'M', dbContext: 'C', provider: 'sqlite' }))
                .toEqual([design, 'Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.Sqlite']);
        });
        it('minimal API: Microsoft.AspNetCore.OpenApi with OpenAPI (the generator refuses without it)', () => {
            expect(requiredPackages({ scaffolder: 'minimalApi', model: 'M', openApi: false })).toEqual([design]);
            expect(requiredPackages({ scaffolder: 'minimalApi', model: 'M', openApi: true })).toEqual([design, 'Microsoft.AspNetCore.OpenApi']);
            expect(requiredPackages({ scaffolder: 'minimalApiEf', model: 'M', dbContext: 'C', provider: 'postgres', openApi: true })).toEqual([
                design, 'Microsoft.EntityFrameworkCore.Tools', 'Npgsql.EntityFrameworkCore.PostgreSQL', 'Microsoft.AspNetCore.OpenApi']);
        });
        it('Razor components with EF: QuickGrid\'s EF adapter and the database developer page the generated code uses', () => {
            expect(requiredPackages({ scaffolder: 'razorComponentsEf', template: 'CRUD', model: 'M', dbContext: 'C', provider: 'sqlserver' })).toEqual([
                design, 'Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.SqlServer',
                'Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter', 'Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore']);
        });
        it('the empty Razor component: none (dotnet new writes it)', () => {
            expect(requiredPackages({ scaffolder: 'razorComponentEmpty', name: 'Banner' })).toEqual([]);
        });
    });

    describe('names', () => {
        it('default names', () => {
            expect(defaultName('razorViewEmpty')).toBe('Index');
            expect(defaultName('razorView', 'Shop.Web.Product', 'Details')).toBe('Details');
            expect(defaultName('razorView', 'Shop.Web.Product', 'List')).toBe('Index');
            expect(defaultName('minimalApi', 'Shop.Web.Product')).toBe('ProductEndpoints');
            expect(defaultName('minimalApiEf', '')).toBe('Endpoints');
            expect(defaultName('razorComponentEmpty')).toBe('Component');
        });
        it('a component name starts with an uppercase letter (Razor treats lowercase tags as HTML)', () => {
            expect(nameProblem('razorComponentEmpty', 'banner')).toBe('componentCase');
            expect(nameProblem('razorComponentEmpty', 'Banner')).toBeUndefined();
            expect(nameProblem('razorViewEmpty', '_Row')).toBeUndefined();
            expect(nameProblem('minimalApi', 'Product Endpoints')).toBe('identifier');
        });
    });

    describe('the files', () => {
        it('the main file that opens', () => {
            expect(generatedMainFile({ scaffolder: 'razorViewEmpty', name: 'Index' }, 'Views/Home')).toBe('Views/Home/Index.cshtml');
            expect(generatedMainFile({ scaffolder: 'razorView', name: 'Details', template: 'Details' }, '')).toBe('Details.cshtml');
            expect(generatedMainFile({ scaffolder: 'minimalApi', name: 'ProductEndpoints' }, 'Endpoints')).toBe('Endpoints/ProductEndpoints.cs');
            expect(generatedMainFile({ scaffolder: 'razorComponentEmpty', name: 'Banner' }, 'Components')).toBe('Components/Banner.razor');
            expect(generatedMainFile({ scaffolder: 'razorComponentsEf', template: 'CRUD', model: 'Shop.Blazor.Models.Movie' }, 'Components/Admin'))
                .toBe('Components/Admin/MoviePages/Index.razor');
            expect(generatedMainFile({ scaffolder: 'razorComponentsEf', template: 'Edit', model: 'Movie' }, '')).toBe('MoviePages/Edit.razor');
        });
        it('the Blazor pages the generator writes (always into Components/Pages/<Model>Pages)', () => {
            expect(blazorTemplateFiles('CRUD')).toEqual(['Create.razor', 'Delete.razor', 'Details.razor', 'Edit.razor', 'Index.razor']);
            expect(blazorTemplateFiles('List')).toEqual(['Index.razor']);
            expect(blazorPagesFolder('Shop.Blazor.Models.Movie')).toBe('MoviePages');
        });
        it('every file a scaffolder writes that must not exist yet', () => {
            expect(generatedFiles({ scaffolder: 'razorComponentsEf', template: 'CRUD', model: 'Movie' }, 'Components/Admin'))
                .toEqual(['Create', 'Delete', 'Details', 'Edit', 'Index'].map(f => `Components/Admin/MoviePages/${f}.razor`));
            expect(generatedFiles({ scaffolder: 'minimalApi', name: 'ProductEndpoints' }, '')).toEqual(['ProductEndpoints.cs']);
        });
    });
});
