import {
    addServiceDefaultsCalls,
    appHostRegistrationStyle,
    aspireResourceName,
    isOrchestrationCandidate,
    isServiceDefaultsProject,
    orchestrationProjectNames,
    orchestrationServiceKind,
    projectsClassName,
    registerInAppHost,
    templateFramework,
} from '../../../../services/aspire/orchestration';

const web = '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';
const worker = '<Project Sdk="Microsoft.NET.Sdk.Worker"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';
const library = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>';
const appHost17 = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" />
    <PackageReference Include="Aspire.Hosting.Dotnet" Version="17.0.2" />
  </ItemGroup>
</Project>`;
const appHost13 = `<Project Sdk="Aspire.AppHost.Sdk/13.0.0">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
</Project>`;
const appHost9 = `<Project Sdk="Microsoft.NET.Sdk">
  <Sdk Name="Aspire.AppHost.Sdk" Version="9.1.0" />
  <PropertyGroup><OutputType>Exe</OutputType><IsAspireHost>true</IsAspireHost></PropertyGroup>
  <ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="9.1.0" /></ItemGroup>
</Project>`;
const serviceDefaults = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><IsAspireSharedProject>true</IsAspireSharedProject></PropertyGroup>
</Project>`;

describe('which projects get Add > .NET Aspire Orchestrator Support', () => {
    it('web and worker projects', () => {
        expect(isOrchestrationCandidate(web)).toBe(true);
        expect(isOrchestrationCandidate(worker)).toBe(true);
        expect(orchestrationServiceKind(web)).toBe('web');
        expect(orchestrationServiceKind(worker)).toBe('worker');
    });

    it('not libraries, AppHosts, ServiceDefaults or test projects', () => {
        expect(isOrchestrationCandidate(library)).toBe(false);
        expect(isOrchestrationCandidate(appHost17)).toBe(false);
        expect(isOrchestrationCandidate(appHost13)).toBe(false);
        expect(isOrchestrationCandidate(serviceDefaults.replace('Microsoft.NET.Sdk"', 'Microsoft.NET.Sdk.Web"'))).toBe(false);
        expect(isOrchestrationCandidate(web.replace('</PropertyGroup>', '<IsTestProject>true</IsTestProject></PropertyGroup>'))).toBe(false);
        // A web SDK library (Razor class libraries use Microsoft.NET.Sdk.Razor, but a web project can be a library)
        expect(isOrchestrationCandidate(web.replace('</PropertyGroup>', '<OutputType>Library</OutputType></PropertyGroup>'))).toBe(false);
    });

    it('a web SDK in a comment does not count', () => {
        expect(isOrchestrationCandidate('<Project Sdk="Microsoft.NET.Sdk"><!-- <Sdk Name="Microsoft.NET.Sdk.Web" /> --></Project>')).toBe(false);
    });

    it('recognises ServiceDefaults by IsAspireSharedProject', () => {
        expect(isServiceDefaultsProject(serviceDefaults)).toBe(true);
        expect(isServiceDefaultsProject(library)).toBe(false);
        expect(isServiceDefaultsProject(serviceDefaults.replace('>true<', '>false<'))).toBe(false);
    });
});

describe('names', () => {
    it('the resource name is the project name in lower case, with hyphens for what Aspire does not allow', () => {
        expect(aspireResourceName('WebApplication1', '')).toBe('webapplication1');
        expect(aspireResourceName('Shop.Web', '')).toBe('shop-web');
        expect(aspireResourceName('My__Odd..Name_', '')).toBe('my-odd-name');
        expect(aspireResourceName('1st.Api', '')).toBe('p1st-api');
    });

    it('a name the AppHost uses already gets a number', () => {
        const source = 'builder.AddProject<Projects.Other>("shop-web");\nbuilder.AddDotnetProject("shop-web2", "../X/X.csproj");';
        expect(aspireResourceName('Shop.Web', source)).toBe('shop-web3');
    });

    it('the Projects class of a project reference', () => {
        expect(projectsClassName('Shop.Web')).toBe('Shop_Web');
        expect(projectsClassName('My-App Api')).toBe('My_App_Api');
    });

    it('the AppHost and ServiceDefaults are named after the solution, with a number when taken', () => {
        expect(orchestrationProjectNames('Shop', () => false)).toEqual({ appHost: 'Shop.AppHost', serviceDefaults: 'Shop.ServiceDefaults' });
        const taken = new Set(['shop.apphost']);
        expect(orchestrationProjectNames('Shop', name => taken.has(name.toLowerCase()))).toEqual({ appHost: 'Shop.AppHost1', serviceDefaults: 'Shop.ServiceDefaults' });
    });
});

describe('how the AppHost registers projects', () => {
    it('Aspire 17 (Aspire.Hosting.Dotnet): by path', () => {
        expect(appHostRegistrationStyle(appHost17)).toBe('path');
    });

    it('Aspire 8 to 13 (the AppHost SDK): ProjectReference and AddProject<Projects.X>', () => {
        expect(appHostRegistrationStyle(appHost13)).toBe('projectReference');
        expect(appHostRegistrationStyle(appHost9)).toBe('projectReference');
    });

    it('Aspire 8 with Central Package Management (IsAspireHost, the version in Directory.Packages.props): ProjectReference', () => {
        const appHost8 = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><IsAspireHost>true</IsAspireHost></PropertyGroup>'
            + '<ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" /></ItemGroup></Project>';
        expect(appHostRegistrationStyle(appHost8, '8.2.2')).toBe('projectReference');
        expect(appHostRegistrationStyle(appHost8, '17.0.2')).toBe('path');
        expect(appHostRegistrationStyle(appHost8)).toBe('path');
    });

    it('Aspire 17 with Central Package Management (no version in the project file): by path', () => {
        expect(appHostRegistrationStyle(appHost17.replace(/ Version="17.0.2"/g, ''))).toBe('path');
    });
});

describe('registerInAppHost', () => {
    const template = 'var builder = DistributedApplication.CreateBuilder(args);\n\nbuilder.Build().Run();\n';

    it('Aspire 17: AddDotnetProject with the path from the AppHost, before Build().Run()', () => {
        const result = registerInAppHost(template, { name: 'Shop.Web', relativePath: '../Shop.Web/Shop.Web.csproj' }, 'path');
        expect(result).toEqual({
            text: 'var builder = DistributedApplication.CreateBuilder(args);\n\nbuilder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");\n\nbuilder.Build().Run();\n',
            resourceName: 'shop-web',
        });
    });

    it('older Aspire: AddProject<Projects.X>', () => {
        const result = registerInAppHost(template, { name: 'Shop.Web', relativePath: '../Shop.Web/Shop.Web.csproj' }, 'projectReference');
        expect(result).toMatchObject({ text: expect.stringContaining('builder.AddProject<Projects.Shop_Web>("shop-web");\n\nbuilder.Build().Run();') });
    });

    it('after the registrations already there, keeping CRLF and indentation', () => {
        const source = 'var builder = DistributedApplication.CreateBuilder(args);\r\n\r\nvar api = builder.AddDotnetProject("api", "../Api/Api.csproj");\r\n\r\nbuilder.Build().Run();\r\n';
        const result = registerInAppHost(source, { name: 'Shop.Web', relativePath: '../Shop.Web/Shop.Web.csproj' }, 'path');
        expect(result).toEqual({
            text: 'var builder = DistributedApplication.CreateBuilder(args);\r\n\r\nvar api = builder.AddDotnetProject("api", "../Api/Api.csproj");\r\n\r\nbuilder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");\r\n\r\nbuilder.Build().Run();\r\n',
            resourceName: 'shop-web',
        });
    });

    it('with another builder variable and await RunAsync', () => {
        const source = 'var b = DistributedApplication.CreateBuilder(args);\nawait b.Build().RunAsync();\n';
        const result = registerInAppHost(source, { name: 'Api', relativePath: '../Api/Api.csproj' }, 'path');
        expect(result).toMatchObject({ text: 'var b = DistributedApplication.CreateBuilder(args);\nb.AddDotnetProject("api", "../Api/Api.csproj");\n\nawait b.Build().RunAsync();\n' });
    });

    it('without Build().Run(): after CreateBuilder', () => {
        const source = 'var builder = DistributedApplication.CreateBuilder(args);\nvar app = builder.Build();\nawait app.RunAsync();\n';
        const result = registerInAppHost(source, { name: 'Api', relativePath: '../Api/Api.csproj' }, 'path');
        expect(result).toMatchObject({ text: 'var builder = DistributedApplication.CreateBuilder(args);\nbuilder.AddDotnetProject("api", "../Api/Api.csproj");\nvar app = builder.Build();\nawait app.RunAsync();\n' });
    });

    it('a project registered already is left alone', () => {
        const byPath = 'var builder = DistributedApplication.CreateBuilder(args);\nbuilder.AddDotnetProject("web", "../Shop.Web/Shop.Web.csproj");\nbuilder.Build().Run();\n';
        expect(registerInAppHost(byPath, { name: 'Shop.Web', relativePath: '../Shop.Web/Shop.Web.csproj' }, 'path')).toEqual({ alreadyRegistered: true });
        const byClass = 'var builder = DistributedApplication.CreateBuilder(args);\nbuilder.AddProject<Projects.Shop_Web>("web");\nbuilder.Build().Run();\n';
        expect(registerInAppHost(byClass, { name: 'Shop.Web', relativePath: '../Shop.Web/Shop.Web.csproj' }, 'projectReference')).toEqual({ alreadyRegistered: true });
    });

    it('no DistributedApplication builder: the line to add instead', () => {
        expect(registerInAppHost('Console.WriteLine();\n', { name: 'Shop.Web', relativePath: '../Shop.Web/Shop.Web.csproj' }, 'path'))
            .toEqual({ line: 'builder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");' });
    });
});

describe('addServiceDefaultsCalls', () => {
    const webProgram = [
        'var builder = WebApplication.CreateBuilder(args);',
        '',
        'builder.Services.AddRazorPages();',
        '',
        'var app = builder.Build();',
        '',
        'app.MapRazorPages();',
        '',
        'app.Run();',
        '',
    ].join('\n');

    it('a web app: AddServiceDefaults after CreateBuilder, MapDefaultEndpoints before Run', () => {
        expect(addServiceDefaultsCalls(webProgram, 'web')).toEqual({
            text: [
                'var builder = WebApplication.CreateBuilder(args);',
                '',
                'builder.AddServiceDefaults();',
                '',
                'builder.Services.AddRazorPages();',
                '',
                'var app = builder.Build();',
                '',
                'app.MapRazorPages();',
                '',
                'app.MapDefaultEndpoints();',
                '',
                'app.Run();',
                '',
            ].join('\n'),
            missing: [],
        });
    });

    it('a worker: AddServiceDefaults only', () => {
        const program = 'using Shop.Worker;\r\n\r\nvar builder = Host.CreateApplicationBuilder(args);\r\nbuilder.Services.AddHostedService<Worker>();\r\n\r\nvar host = builder.Build();\r\nhost.Run();\r\n';
        expect(addServiceDefaultsCalls(program, 'worker')).toEqual({
            text: 'using Shop.Worker;\r\n\r\nvar builder = Host.CreateApplicationBuilder(args);\r\n\r\nbuilder.AddServiceDefaults();\r\n\r\nbuilder.Services.AddHostedService<Worker>();\r\n\r\nvar host = builder.Build();\r\nhost.Run();\r\n',
            missing: [],
        });
    });

    it('a CreateBuilder over several lines, await RunAsync, other variable names', () => {
        const program = 'var b = WebApplication.CreateBuilder(new WebApplicationOptions\n{\n    Args = args,\n});\nvar web = b.Build();\nawait web.RunAsync();\n';
        expect(addServiceDefaultsCalls(program, 'web')).toEqual({
            text: 'var b = WebApplication.CreateBuilder(new WebApplicationOptions\n{\n    Args = args,\n});\n\nb.AddServiceDefaults();\n\nvar web = b.Build();\n\nweb.MapDefaultEndpoints();\n\nawait web.RunAsync();\n',
            missing: [],
        });
    });

    it('without a Run call: MapDefaultEndpoints right after Build', () => {
        const program = 'var builder = WebApplication.CreateSlimBuilder(args);\nvar app = builder.Build();\nreturn app;\n';
        expect(addServiceDefaultsCalls(program, 'web')).toMatchObject({
            text: 'var builder = WebApplication.CreateSlimBuilder(args);\n\nbuilder.AddServiceDefaults();\n\nvar app = builder.Build();\n\napp.MapDefaultEndpoints();\n\nreturn app;\n',
        });
    });

    it('calls that are there already are not added twice', () => {
        const program = 'var builder = WebApplication.CreateBuilder(args);\nbuilder.AddServiceDefaults();\nvar app = builder.Build();\napp.MapDefaultEndpoints();\napp.Run();\n';
        expect(addServiceDefaultsCalls(program, 'web')).toEqual({ text: program, missing: [] });
    });

    it('a Startup class or Host.CreateDefaultBuilder: nothing changed, the lines named', () => {
        const program = 'public class Program { public static void Main(string[] args) => Host.CreateDefaultBuilder(args).Build().Run(); }\n';
        expect(addServiceDefaultsCalls(program, 'web')).toEqual({ text: program, missing: ['builder.AddServiceDefaults();', 'app.MapDefaultEndpoints();'] });
        expect(addServiceDefaultsCalls(program, 'worker')).toEqual({ text: program, missing: ['builder.AddServiceDefaults();'] });
    });

    it('a builder but no Build(): AddServiceDefaults added, MapDefaultEndpoints named', () => {
        const program = 'var builder = WebApplication.CreateBuilder(args);\nStart(builder);\n';
        expect(addServiceDefaultsCalls(program, 'web')).toEqual({
            text: 'var builder = WebApplication.CreateBuilder(args);\n\nbuilder.AddServiceDefaults();\n\nStart(builder);\n',
            missing: ['app.MapDefaultEndpoints();'],
        });
    });
});

describe('templateFramework', () => {
    const choices = ['net10.0', 'net11.0'];

    it('the project framework when the template offers it', () => {
        expect(templateFramework(['net10.0'], choices)).toEqual({ framework: 'net10.0' });
        expect(templateFramework(['net11.0'], choices)).toEqual({ framework: 'net11.0' });
    });

    it('a project on a newer framework than the template knows: the newest it offers', () => {
        expect(templateFramework(['net12.0'], choices)).toEqual({ framework: 'net11.0' });
    });

    it('the lowest framework of a multi-targeted project; platform suffixes ignored', () => {
        expect(templateFramework(['net11.0', 'net10.0-windows'], choices)).toEqual({ framework: 'net10.0' });
    });

    it('a project on an older framework: refused with the oldest the templates make', () => {
        expect(templateFramework(['net8.0'], choices)).toEqual({ tooOld: 'net8.0', oldest: 'net10.0' });
    });

    it('no framework choice in the template or unknown frameworks: no -f', () => {
        expect(templateFramework(['net10.0'], [])).toEqual({});
        expect(templateFramework([], choices)).toEqual({});
        expect(templateFramework(['netstandard2.0'], choices)).toEqual({});
    });
});
