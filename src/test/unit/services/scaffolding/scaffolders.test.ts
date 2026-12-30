import {
    SCAFFOLDERS, codegeneratorArgs, defaultName, generatedMainFile, nameProblem, packageVersion, pluralize, requiredPackages, scaffoldFailure,
    providerOf,
} from '../../../../services/scaffolding/scaffolders';
import { ScaffoldRequest } from '../../../../types/scaffolding';

const ef = (request: Partial<ScaffoldRequest>): ScaffoldRequest => ({
    scaffolder: 'mvcControllerEf', name: 'ProductsController', model: 'Shop.Web.Product', dbContext: 'Shop.Web.ShopContext', newDbContext: false,
    provider: 'sqlite', generateViews: true, referenceScripts: true, useLayout: true, layout: '', ...request,
});

describe('scaffolders', () => {
    it('lists the Visual Studio scaffolders by category', () => {
        expect(SCAFFOLDERS.map(s => s.name)).toEqual([
            'MVC Controller - Empty',
            'MVC Controller with read/write actions',
            'MVC Controller with views, using Entity Framework',
            'Razor View - Empty',
            'Razor View',
            'API Controller - Empty',
            'API Controller with read/write actions',
            'API Controller with actions, using Entity Framework',
            'API with read/write endpoints',
            'API with read/write endpoints, using Entity Framework',
            'Razor Page - Empty',
            'Razor Pages using Entity Framework (CRUD)',
            'Razor Component',
            'Razor Components using Entity Framework (CRUD)',
            'Identity',
        ]);
        expect(new Set(SCAFFOLDERS.map(s => s.category))).toEqual(new Set(['MVC', 'API', 'Razor Pages', 'Razor Component', 'Identity']));
    });

    describe('codegeneratorArgs', () => {
        const project = '/w/Shop.Web/Shop.Web.csproj';
        it('MVC controller with views using EF: model, context, provider, folder, scripts and default layout', () => {
            expect(codegeneratorArgs(ef({}), project, 'Controllers')).toEqual([
                'aspnet-codegenerator', '-p', project, 'controller', '-name', 'ProductsController', '-m', 'Shop.Web.Product', '-dc', 'Shop.Web.ShopContext',
                '-dbProvider', 'sqlite', '-outDir', 'Controllers', '-scripts', '-udl',
            ]);
        });
        it('without views, without scripts, a custom layout', () => {
            expect(codegeneratorArgs(ef({ generateViews: false }), project, '')).toEqual([
                'aspnet-codegenerator', '-p', project, 'controller', '-name', 'ProductsController', '-m', 'Shop.Web.Product', '-dc', 'Shop.Web.ShopContext',
                '-dbProvider', 'sqlite', '-nv',
            ]);
            expect(codegeneratorArgs(ef({ referenceScripts: false, layout: '~/Views/Shared/_Admin.cshtml' }), project, '').slice(-2))
                .toEqual(['-l', '~/Views/Shared/_Admin.cshtml']);
            expect(codegeneratorArgs(ef({ referenceScripts: false, useLayout: false }), project, '')).not.toContain('-udl');
        });
        it('empty and read/write controllers', () => {
            expect(codegeneratorArgs({ scaffolder: 'mvcControllerEmpty', name: 'HomeController' }, project, 'Controllers'))
                .toEqual(['aspnet-codegenerator', '-p', project, 'controller', '-name', 'HomeController', '-outDir', 'Controllers']);
            expect(codegeneratorArgs({ scaffolder: 'mvcControllerActions', name: 'OrdersController' }, project, '')).toEqual(
                ['aspnet-codegenerator', '-p', project, 'controller', '-name', 'OrdersController', '-actions']);
            expect(codegeneratorArgs({ scaffolder: 'apiControllerEmpty', name: 'ValuesController' }, project, '')).toEqual(
                ['aspnet-codegenerator', '-p', project, 'controller', '-api', '-name', 'ValuesController']);
            expect(codegeneratorArgs({ scaffolder: 'apiControllerActions', name: 'ValuesController' }, project, '')).toEqual(
                ['aspnet-codegenerator', '-p', project, 'controller', '-api', '-name', 'ValuesController', '-actions']);
        });
        it('API controller with EF actions: no views', () => {
            expect(codegeneratorArgs(ef({ scaffolder: 'apiControllerEf' }), project, 'Controllers')).toEqual([
                'aspnet-codegenerator', '-p', project, 'controller', '-api', '-name', 'ProductsController', '-m', 'Shop.Web.Product', '-dc', 'Shop.Web.ShopContext',
                '-dbProvider', 'sqlite', '-outDir', 'Controllers',
            ]);
        });
        it('Razor pages: empty with a name, EF CRUD into the folder', () => {
            expect(codegeneratorArgs({ scaffolder: 'razorPageEmpty', name: 'About' }, project, 'Pages')).toEqual(
                ['aspnet-codegenerator', '-p', project, 'razorpage', 'About', 'Empty', '-outDir', 'Pages']);
            expect(codegeneratorArgs(ef({ scaffolder: 'razorPagesEf', name: undefined }), project, 'Pages/Products')).toEqual([
                'aspnet-codegenerator', '-p', project, 'razorpage', '-m', 'Shop.Web.Product', '-dc', 'Shop.Web.ShopContext', '-dbProvider', 'sqlite',
                '-outDir', 'Pages/Products', '-scripts', '-udl',
            ]);
        });
        it('Identity: context, provider, the chosen files or all, layout, user class, overwrite', () => {
            expect(codegeneratorArgs({ scaffolder: 'identity', dbContext: 'Shop.Web.Data.IdentityContext', newDbContext: true, provider: 'sqlite', identityFiles: ['Account.Login', 'Account.Register'] }, project, 'Pages'))
                .toEqual(['aspnet-codegenerator', '-p', project, 'identity', '-dc', 'Shop.Web.Data.IdentityContext', '-dbProvider', 'sqlite', '-fi', 'Account.Login;Account.Register']);
            expect(codegeneratorArgs({ scaffolder: 'identity', dbContext: 'X', provider: 'sqlserver', identityFiles: [], layout: '~/Pages/Shared/_Layout.cshtml', userClass: 'ShopUser', overwrite: true }, project, ''))
                .toEqual(['aspnet-codegenerator', '-p', project, 'identity', '-dc', 'X', '-dbProvider', 'sqlserver', '-l', '~/Pages/Shared/_Layout.cshtml', '-u', 'ShopUser', '-f']);
        });
    });

    describe('the namespace of the target folder (RootNamespace + folders), as Visual Studio writes it', () => {
        const project = '/w/Api/Api.csproj';
        const ns = 'Api.Controllers';
        const nsArgs = (request: ScaffoldRequest) => {
            const args = codegeneratorArgs(request, project, 'Controllers', ns);
            // razorpage refuses `-namespace` ("Sequence contains more than one matching element", 10.0): its long name
            const at = args.indexOf(/^razorPage/.test(request.scaffolder) ? '--namespaceName' : '-namespace');
            return at < 0 ? undefined : args[at + 1];
        };
        it.each([
            ['mvcControllerEmpty'], ['mvcControllerActions'], ['apiControllerEmpty'], ['apiControllerActions'], ['razorPageEmpty'],
        ] as const)('%s passes the namespace (the generator writes MyApp.Namespace without it)', id => {
            expect(nsArgs({ scaffolder: id, name: id === 'razorPageEmpty' ? 'About' : 'ValuesController' })).toBe(ns);
        });
        it.each([['mvcControllerEf'], ['apiControllerEf'], ['razorPagesEf']] as const)('%s passes the namespace', id => {
            expect(nsArgs(ef({ scaffolder: id }))).toBe(ns);
        });
        it('razorpage gets --namespaceName, never -namespace', () => {
            expect(codegeneratorArgs({ scaffolder: 'razorPageEmpty', name: 'About' }, project, 'Pages', 'Api.Pages')).not.toContain('-namespace');
        });
        it('Identity has no namespace option: its pages go to Areas/Identity with their own', () => {
            expect(nsArgs({ scaffolder: 'identity', dbContext: 'X', provider: 'sqlite', identityFiles: [] })).toBeUndefined();
        });
        it('no namespace known: no option', () => {
            expect(codegeneratorArgs({ scaffolder: 'apiControllerEmpty', name: 'ValuesController' }, project, '')).not.toContain('-namespace');
        });
    });

    describe('requiredPackages', () => {
        it('the code generation package always; EF Tools and the provider for EF scaffolders; Identity its two packages', () => {
            expect(requiredPackages({ scaffolder: 'mvcControllerEmpty' })).toEqual(['Microsoft.VisualStudio.Web.CodeGeneration.Design']);
            expect(requiredPackages({ scaffolder: 'razorPagesEf', provider: 'sqlite' })).toEqual([
                'Microsoft.VisualStudio.Web.CodeGeneration.Design', 'Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.Sqlite']);
            expect(requiredPackages({ scaffolder: 'apiControllerEf', provider: 'postgres' })).toContain('Npgsql.EntityFrameworkCore.PostgreSQL');
            expect(requiredPackages({ scaffolder: 'identity', provider: 'sqlserver' })).toEqual([
                'Microsoft.VisualStudio.Web.CodeGeneration.Design', 'Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.SqlServer',
                'Microsoft.AspNetCore.Identity.UI', 'Microsoft.AspNetCore.Identity.EntityFrameworkCore']);
        });
    });

    describe('providerOf', () => {
        it('the provider of the referenced packages, SQL Server (Visual Studio\'s default) without one', () => {
            expect(providerOf(['Microsoft.EntityFrameworkCore.Sqlite', 'Microsoft.EntityFrameworkCore.Design'])).toBe('sqlite');
            expect(providerOf(['npgsql.entityframeworkcore.postgresql'])).toBe('postgres');
            expect(providerOf(['Microsoft.EntityFrameworkCore.Cosmos'])).toBe('cosmos');
            expect(providerOf(['Microsoft.EntityFrameworkCore.SqlServer'])).toBe('sqlserver');
            expect(providerOf([])).toBeUndefined();
        });
    });

    describe('packageVersion', () => {
        const versions = ['8.0.0', '8.0.7', '9.0.0', '10.0.0', '10.0.3', '11.0.0-preview.1'];
        it('the newest stable version of the target framework\'s major version', () => {
            expect(packageVersion('Microsoft.VisualStudio.Web.CodeGeneration.Design', versions, 'net10.0', [])).toBe('10.0.3');
            expect(packageVersion('Microsoft.VisualStudio.Web.CodeGeneration.Design', versions, 'net8.0', [])).toBe('8.0.7');
        });
        it('no version of that major: the newest older one', () => {
            expect(packageVersion('X', ['8.0.1', '9.0.2', '11.0.0'], 'net10.0', [])).toBe('9.0.2');
        });
        it('Entity Framework packages take the version of the Entity Framework Core the project has', () => {
            expect(packageVersion('Microsoft.EntityFrameworkCore.Tools', ['10.0.16', '10.0.20'], 'net10.0',
                [{ id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.16' }])).toBe('10.0.16');
            expect(packageVersion('Microsoft.EntityFrameworkCore.Tools', ['10.0.16', '10.0.20'], 'net10.0', [])).toBe('10.0.20');
        });
        // #203: a net11.0 project on EF Core 10 got Identity.EntityFrameworkCore 11, which brought EF Core 11 next to the 10.0.16 provider
        const ef10 = [{ id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.16' }];
        const aspNet = ['10.0.0', '10.0.17', '11.0.0', '11.0.1', '12.0.0-preview.1'];
        it('packages that depend on Entity Framework Core take the newest version of the project\'s EF Core major, not the framework\'s', () => {
            for (const id of ['Microsoft.AspNetCore.Identity.EntityFrameworkCore', 'Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter',
                'Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore', 'Npgsql.EntityFrameworkCore.PostgreSQL']) {
                expect([id, packageVersion(id, aspNet, 'net11.0', ef10)]).toEqual([id, '10.0.17']);
            }
        });
        it('the project\'s own Entity Framework packages also on a newer framework: the exact version', () => {
            expect(packageVersion('Microsoft.EntityFrameworkCore.Tools', ['10.0.16', '11.0.1'], 'net11.0', ef10)).toBe('10.0.16');
            expect(packageVersion('Microsoft.EntityFrameworkCore.SqlServer', ['10.0.16', '11.0.1'], 'net11.0', ef10)).toBe('10.0.16');
        });
        it('without Entity Framework Core in the project they follow the framework', () => {
            expect(packageVersion('Microsoft.AspNetCore.Identity.EntityFrameworkCore', aspNet, 'net11.0', [])).toBe('11.0.1');
            expect(packageVersion('Npgsql.EntityFrameworkCore.PostgreSQL', aspNet, 'net11.0', [{ id: 'Serilog', version: '4.1.0' }])).toBe('11.0.1');
        });
        it('the EF Core major has no version of the package: the newest older one', () => {
            expect(packageVersion('Npgsql.EntityFrameworkCore.PostgreSQL', ['9.0.4', '11.0.0'], 'net11.0', ef10)).toBe('9.0.4');
        });
        it('packages that do not depend on Entity Framework Core still follow the framework', () => {
            expect(packageVersion('Microsoft.AspNetCore.Identity.UI', aspNet, 'net11.0', ef10)).toBe('11.0.1');
            expect(packageVersion('Microsoft.AspNetCore.OpenApi', aspNet, 'net11.0', ef10)).toBe('11.0.1');
        });
        it('no versions known: undefined (dotnet picks)', () => {
            expect(packageVersion('X', [], 'net10.0', [])).toBeUndefined();
        });
    });

    describe('names', () => {
        it('pluralizes model names as the generator does for controller names', () => {
            expect(pluralize('Product')).toBe('Products');
            expect(pluralize('Category')).toBe('Categories');
            expect(pluralize('Day')).toBe('Days');
            expect(pluralize('Box')).toBe('Boxes');
            expect(pluralize('Address')).toBe('Addresses');
        });
        it('default names like Visual Studio\'s', () => {
            expect(defaultName('mvcControllerEmpty')).toBe('HomeController');
            expect(defaultName('apiControllerActions')).toBe('ValuesController');
            expect(defaultName('razorPageEmpty')).toBe('Index');
            expect(defaultName('mvcControllerEf', 'Shop.Web.Category')).toBe('CategoriesController');
            expect(defaultName('apiControllerEf', 'Order')).toBe('OrdersController');
        });
        it('a controller name must be an identifier ending with Controller', () => {
            expect(nameProblem('mvcControllerEmpty', 'HomeController')).toBeUndefined();
            expect(nameProblem('mvcControllerEmpty', 'Home')).toBe('controllerSuffix');
            expect(nameProblem('apiControllerEf', '1Controller')).toBeDefined();
            expect(nameProblem('razorPageEmpty', 'About')).toBeUndefined();
            expect(nameProblem('razorPageEmpty', 'My Page')).toBeDefined();
            expect(nameProblem('razorPageEmpty', '')).toBeDefined();
        });
    });

    describe('generatedMainFile', () => {
        it('the file that opens afterwards, relative to the project', () => {
            expect(generatedMainFile({ scaffolder: 'mvcControllerEf', name: 'ProductsController' }, 'Controllers')).toBe('Controllers/ProductsController.cs');
            expect(generatedMainFile({ scaffolder: 'apiControllerEmpty', name: 'ValuesController' }, '')).toBe('ValuesController.cs');
            expect(generatedMainFile({ scaffolder: 'razorPageEmpty', name: 'About' }, 'Pages')).toBe('Pages/About.cshtml');
            expect(generatedMainFile({ scaffolder: 'razorPagesEf' }, 'Pages/Products')).toBe('Pages/Products/Index.cshtml');
            expect(generatedMainFile({ scaffolder: 'identity' }, '')).toBe('ScaffoldingReadMe.txt');
        });
    });

    describe('scaffoldFailure', () => {
        it('a stack trace means the generator failed although it exits with 0; the reason is the line above it', () => {
            const output = 'Building project ...\nRunning the generator \'controller\'...\nTo scaffold, install the following Entity Framework core packages and try again: Microsoft.EntityFrameworkCore.SqlServer.\n   at Microsoft.VisualStudio.Web.CodeGeneration.ActionInvoker.<BuildCommandLine>b__6_0()\n   at Microsoft.Extensions.CommandLineUtils.CommandLineApplication.Execute(String[] args)\nRunTime 00:00:03.16\n';
            expect(scaffoldFailure(0, output)).toBe('To scaffold, install the following Entity Framework core packages and try again: Microsoft.EntityFrameworkCore.SqlServer.');
        });
        it('a failed build: exit code 1, the first compiler error', () => {
            const output = '/w/Broken.cs(1,15): error CS1513: } expected [/w/Shop.Web.csproj]\n    1 Error(s)\n';
            expect(scaffoldFailure(1, output)).toBe('/w/Broken.cs(1,15): error CS1513: } expected [/w/Shop.Web.csproj]');
        });
        it('success: undefined', () => {
            expect(scaffoldFailure(0, 'Added Controller : \'/Controllers/ProductsController.cs\'.\nRunTime 00:00:05.42')).toBeUndefined();
        });
        it('a failure without a recognizable line: the last line', () => {
            expect(scaffoldFailure(2, 'something\nwent wrong\n')).toBe('went wrong');
        });
    });
});
