const openDocuments = vi.hoisted((): { uri: { fsPath: string }; isDirty: boolean }[] => ([]));
const ui = {
    answers: [] as (string | undefined)[],
    infos: [] as string[],
    warnings: [] as string[],
    errors: [] as string[],
    picks: [] as string[],
};
vi.mock('vscode', () => ({
    window: {
        showInformationMessage: vi.fn(async (message: string, ...rest: unknown[]) => {
            ui.infos.push(message);
            // Modal questions take the next answer; plain messages none
            return typeof rest[0] === 'object' ? ui.answers.shift() : undefined;
        }),
        showWarningMessage: vi.fn(async (message: string) => { ui.warnings.push(message); return undefined; }),
        showErrorMessage: vi.fn(async (message: string) => { ui.errors.push(message); return undefined; }),
        showQuickPick: vi.fn(async (items: { label: string }[]) => { ui.picks.push(items.map(item => item.label).join(',')); return items[items.length - 1]; }),
        withProgress: vi.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    },
    workspace: { textDocuments: openDocuments },
    ProgressLocation: { Notification: 15 },
    env: { language: 'en' },
}));
vi.mock('../../../../services/templates/templateService', () => ({ dotnet: vi.fn() }));
vi.mock('../../../../services/templates/templateCache', () => ({ readTemplates: vi.fn(), forgetTemplates: vi.fn() }));
vi.mock('../../../../services/debug/aspire/aspireHints', () => ({ showAppHostHints: vi.fn() }));
vi.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: {} }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: {} }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { addAspireOrchestratorSupport, OrchestrationDeps } from '../../../../services/aspire/orchestrationCommand';
import { TemplateInfo } from '../../../../types/templateWizard';

const template = (shortName: string): TemplateInfo => ({
    identity: `Aspire.${shortName}`, name: shortName, shortName, description: '', type: 'project', tags: [],
    options: [{ name: 'framework', symbol: 'Framework', type: 'choice', label: 'Framework', defaultValue: 'net10.0', choices: [{ value: 'net10.0', description: '' }, { value: 'net11.0', description: '' }] }],
});

const webProgram = 'var builder = WebApplication.CreateBuilder(args);\n\nvar app = builder.Build();\n\napp.MapGet("/", () => "Hi");\n\napp.Run();\n';

describe('Add > .NET Aspire Orchestrator Support', () => {
    let dir: string;
    let solutionProjects: string[];
    let templatesInstalled: boolean;
    let commands: string[][];
    let startup: { project: string; ask: boolean; profile?: string } | undefined;
    let hints: string[];
    let deps: OrchestrationDeps;

    const write = (relative: string, text: string) => {
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    const read = (relative: string) => fs.readFileSync(path.join(dir, relative), 'utf8');
    const webProject = (name: string, tfm = 'net10.0') => {
        const file = write(`${name}/${name}.csproj`, `<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
        write(`${name}/Program.cs`, webProgram);
        solutionProjects.push(file);
        return file;
    };

    /** What `dotnet new aspire-*` writes (Aspire 17.0.2), `dotnet new install` */
    const fakeDotnet = async (args: string[]) => {
        commands.push(args);
        if (args[1] === 'install') {
            templatesInstalled = true;
            return { code: 0, output: 'Success' };
        }
        const [, shortName, , name, , out] = args;
        const framework = args[args.indexOf('--framework') + 1] ?? 'net10.0';
        if (shortName === 'aspire-servicedefaults') {
            fs.mkdirSync(out, { recursive: true });
            fs.writeFileSync(path.join(out, `${name}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${framework}</TargetFramework>\n    <IsAspireSharedProject>true</IsAspireSharedProject>\n  </PropertyGroup>\n</Project>\n`);
            fs.writeFileSync(path.join(out, 'Extensions.cs'), '// ServiceDefaults');
        } else {
            fs.mkdirSync(path.join(out, 'Properties'), { recursive: true });
            fs.writeFileSync(path.join(out, `${name}.csproj`), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n  </PropertyGroup>\n  <ItemGroup>\n'
                + '    <PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" />\n    <PackageReference Include="Aspire.Hosting.Dotnet" Version="17.0.2" />\n  </ItemGroup>\n</Project>\n');
            fs.writeFileSync(path.join(out, 'AppHost.cs'), 'var builder = DistributedApplication.CreateBuilder(args);\n\nbuilder.Build().Run();\n');
        }
        return { code: 0, output: 'The template was created successfully.' };
    };

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aspire-orchestration-')));
        write('Shop.slnx', '<Solution />');
        solutionProjects = [];
        templatesInstalled = true;
        commands = [];
        startup = undefined;
        hints = [];
        Object.assign(ui, { answers: [], infos: [], warnings: [], errors: [], picks: [] });
        deps = {
            solution: () => ({
                solutionPath: path.join(dir, 'Shop.slnx'),
                projectPaths: () => [...solutionProjects],
                addProject: async file => { solutionProjects.push(file); },
                setStartupProject: async (project, ask, profile) => { startup = { project, ask, profile }; },
            }),
            readTemplates: async () => templatesInstalled ? [template('aspire-apphost'), template('aspire-servicedefaults'), template('webapp')] : [template('webapp')],
            forgetTemplates: vi.fn(),
            dotnet: fakeDotnet,
            addReference: async (project, reference) => {
                const relative = path.relative(path.dirname(project), reference);
                fs.writeFileSync(project, fs.readFileSync(project, 'utf8').replace('</Project>', `  <ItemGroup>\n    <ProjectReference Include="${relative}" />\n  </ItemGroup>\n</Project>`));
                commands.push(['add', path.basename(project), 'reference', path.basename(reference)]);
                return undefined;
            },
            launchProfileNames: () => ['https', 'http'],
            appHostCreated: file => hints.push(file),
        };
    });
    afterEach(() => { openDocuments.length = 0; fs.rmSync(dir, { recursive: true, force: true }); });

    it('the first project: asks once, creates the AppHost and ServiceDefaults, enlists the project, makes the AppHost the startup project', async () => {
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];

        await addAspireOrchestratorSupport(web, deps);

        expect(commands).toEqual([
            ['new', 'aspire-servicedefaults', '-n', 'Shop.ServiceDefaults', '-o', path.join(dir, 'Shop.ServiceDefaults'), '--framework', 'net10.0'],
            ['new', 'aspire-apphost', '-n', 'Shop.AppHost', '-o', path.join(dir, 'Shop.AppHost')],
            ['add', 'Shop.Web.csproj', 'reference', 'Shop.ServiceDefaults.csproj'],
        ]);
        expect(solutionProjects.map(file => path.basename(file))).toEqual(['Shop.Web.csproj', 'Shop.ServiceDefaults.csproj', 'Shop.AppHost.csproj']);
        expect(read('Shop.AppHost/AppHost.cs')).toBe('var builder = DistributedApplication.CreateBuilder(args);\n\nbuilder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");\n\nbuilder.Build().Run();\n');
        expect(read('Shop.Web/Program.cs')).toBe('var builder = WebApplication.CreateBuilder(args);\n\nbuilder.AddServiceDefaults();\n\nvar app = builder.Build();\n\napp.MapGet("/", () => "Hi");\n\napp.MapDefaultEndpoints();\n\napp.Run();\n');
        expect(startup).toEqual({ project: path.join(dir, 'Shop.AppHost', 'Shop.AppHost.csproj'), ask: false, profile: 'https' });
        expect(hints).toEqual([path.join(dir, 'Shop.AppHost', 'Shop.AppHost.csproj')]);
        expect(ui.infos[0]).toBe('Add .NET Aspire orchestration to Shop.Web?');
        expect(ui.infos[ui.infos.length - 1]).toBe('Shop.Web is registered in Shop.AppHost and uses Shop.ServiceDefaults.');
        expect(ui.errors).toEqual([]);
        expect(ui.warnings).toEqual([]);
    });

    it('a second project is only registered: no new projects, no question, the startup project stays', async () => {
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];
        await addAspireOrchestratorSupport(web, deps);
        const api = webProject('Shop.Api');
        commands = [];
        startup = undefined;
        ui.infos = [];

        await addAspireOrchestratorSupport(api, deps);

        expect(commands).toEqual([['add', 'Shop.Api.csproj', 'reference', 'Shop.ServiceDefaults.csproj']]);
        expect(read('Shop.AppHost/AppHost.cs')).toContain('builder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");\n\nbuilder.AddDotnetProject("shop-api", "../Shop.Api/Shop.Api.csproj");\n\nbuilder.Build().Run();');
        expect(startup).toBeUndefined();
        expect(ui.infos).toEqual(['Shop.Api is registered in Shop.AppHost and uses Shop.ServiceDefaults.']);
    });

    it('cancelled at the question: nothing changes', async () => {
        const web = webProject('Shop.Web');
        ui.answers = [undefined];

        await addAspireOrchestratorSupport(web, deps);

        expect(commands).toEqual([]);
        expect(read('Shop.Web/Program.cs')).toBe(webProgram);
        expect(startup).toBeUndefined();
    });

    it('missing templates: offers dotnet new install Aspire.ProjectTemplates, then goes on', async () => {
        const web = webProject('Shop.Web');
        templatesInstalled = false;
        ui.answers = ['Install', 'Add'];

        await addAspireOrchestratorSupport(web, deps);

        expect(ui.infos[0]).toBe('The .NET Aspire project templates are not installed. Install them with dotnet new install Aspire.ProjectTemplates?');
        expect(commands[0]).toEqual(['new', 'install', 'Aspire.ProjectTemplates']);
        expect(deps.forgetTemplates).toHaveBeenCalled();
        expect(fs.existsSync(path.join(dir, 'Shop.AppHost', 'Shop.AppHost.csproj'))).toBe(true);
    });

    it('missing templates and no install: nothing changes', async () => {
        const web = webProject('Shop.Web');
        templatesInstalled = false;
        ui.answers = [undefined];

        await addAspireOrchestratorSupport(web, deps);

        expect(commands).toEqual([]);
        expect(solutionProjects).toEqual([web]);
    });

    it('a project on a framework older than the templates make: refused before anything is created', async () => {
        const web = webProject('Shop.Web', 'net8.0');

        await addAspireOrchestratorSupport(web, deps);

        expect(ui.warnings).toEqual(['Shop.Web targets net8.0, and the installed .NET Aspire templates make projects for net10.0 or later, which Shop.Web cannot reference. Change its target framework first.']);
        expect(commands).toEqual([]);
    });

    it('a Program.cs it cannot place the calls in: the reference and the registration are made, the lines named', async () => {
        const web = webProject('Shop.Web');
        const program = 'public class Program { public static void Main(string[] args) => CreateHostBuilder(args).Build().Run(); }\n';
        write('Shop.Web/Program.cs', program);
        ui.answers = ['Add'];

        await addAspireOrchestratorSupport(web, deps);

        expect(read('Shop.Web/Program.cs')).toBe(program);
        expect(read('Shop.AppHost/AppHost.cs')).toContain('AddDotnetProject("shop-web"');
        expect(ui.warnings).toEqual(['Shop.Web is in .NET Aspire orchestration, but some code could not be placed. Add it by hand: Program.cs: builder.AddServiceDefaults(); app.MapDefaultEndpoints();']);
    });

    it('a read-only Program.cs and AppHost.cs (a lock, file permissions): what could not be written is named to add by hand, no raw error', async () => {
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];
        await addAspireOrchestratorSupport(web, deps);
        const api = webProject('Shop.Api');
        const appHostCs = path.join(dir, 'Shop.AppHost', 'AppHost.cs');
        const before = read('Shop.AppHost/AppHost.cs');
        fs.chmodSync(path.join(dir, 'Shop.Api', 'Program.cs'), 0o444);
        fs.chmodSync(appHostCs, 0o444);
        ui.infos = [];
        ui.warnings = [];
        try {
            await expect(addAspireOrchestratorSupport(api, deps)).resolves.toBeUndefined();
        } finally {
            fs.chmodSync(path.join(dir, 'Shop.Api', 'Program.cs'), 0o644);
            fs.chmodSync(appHostCs, 0o644);
        }

        expect(read('Shop.Api/Program.cs')).toBe(webProgram);
        expect(read('Shop.AppHost/AppHost.cs')).toBe(before);
        expect(ui.warnings).toEqual(['Shop.Api is in .NET Aspire orchestration, but some code could not be placed. Add it by hand: '
            + 'AppHost.cs: builder.AddDotnetProject("shop-api", "../Shop.Api/Shop.Api.csproj"); Program.cs: builder.AddServiceDefaults(); app.MapDefaultEndpoints();']);
        expect(ui.infos).toEqual([]);
    });

    it('a Program.cs open with unsaved changes is not written behind the editor: its lines are named to add by hand', async () => {
        const web = webProject('Shop.Web');
        openDocuments.push({ uri: { fsPath: path.join(dir, 'Shop.Web', 'Program.cs') }, isDirty: true });
        ui.answers = ['Add'];

        await addAspireOrchestratorSupport(web, deps);

        expect(read('Shop.Web/Program.cs')).toBe(webProgram);
        expect(read('Shop.AppHost/AppHost.cs')).toContain('AddDotnetProject("shop-web"');
        expect(ui.warnings).toEqual(['Shop.Web is in .NET Aspire orchestration, but some code could not be placed. Add it by hand: Program.cs: builder.AddServiceDefaults(); app.MapDefaultEndpoints();']);
    });

    it('an AppHost of Aspire 8 to 13: a ProjectReference and AddProject<Projects.X>', async () => {
        const appHost = write('Shop.AppHost/Shop.AppHost.csproj', '<Project Sdk="Aspire.AppHost.Sdk/13.0.0">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n  </PropertyGroup>\n</Project>\n');
        write('Shop.AppHost/AppHost.cs', 'var builder = DistributedApplication.CreateBuilder(args);\n\nbuilder.Build().Run();\n');
        const defaults = write('Shop.ServiceDefaults/Shop.ServiceDefaults.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <IsAspireSharedProject>true</IsAspireSharedProject>\n  </PropertyGroup>\n</Project>\n');
        solutionProjects.push(appHost, defaults);
        const web = webProject('Shop.Web');

        await addAspireOrchestratorSupport(web, deps);

        expect(commands).toEqual([
            ['add', 'Shop.Web.csproj', 'reference', 'Shop.ServiceDefaults.csproj'],
            ['add', 'Shop.AppHost.csproj', 'reference', 'Shop.Web.csproj'],
        ]);
        expect(read('Shop.AppHost/AppHost.cs')).toContain('builder.AddProject<Projects.Shop_Web>("shop-web");');
    });

    it('a worker: AddServiceDefaults only', async () => {
        const worker = write('Shop.Worker/Shop.Worker.csproj', '<Project Sdk="Microsoft.NET.Sdk.Worker">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        write('Shop.Worker/Program.cs', 'var builder = Host.CreateApplicationBuilder(args);\nvar host = builder.Build();\nhost.Run();\n');
        solutionProjects.push(worker);
        ui.answers = ['Add'];

        await addAspireOrchestratorSupport(worker, deps);

        expect(read('Shop.Worker/Program.cs')).toBe('var builder = Host.CreateApplicationBuilder(args);\n\nbuilder.AddServiceDefaults();\n\nvar host = builder.Build();\nhost.Run();\n');
        expect(read('Shop.AppHost/AppHost.cs')).toContain('builder.AddDotnetProject("shop-worker", "../Shop.Worker/Shop.Worker.csproj");');
    });

    it('a folder named like the new project: the next free name', async () => {
        write('Shop.AppHost/notes.txt', 'mine');
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];

        await addAspireOrchestratorSupport(web, deps);

        expect(fs.existsSync(path.join(dir, 'Shop.AppHost1', 'Shop.AppHost1.csproj'))).toBe(true);
        expect(read('Shop.AppHost/notes.txt')).toBe('mine');
    });

    it('a failed dotnet new: an error, nothing enlisted', async () => {
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];
        deps.dotnet = async args => { commands.push(args); return { code: 1, output: 'error: no network' }; };

        await addAspireOrchestratorSupport(web, deps);

        expect(ui.errors).toEqual(['Creating Shop.ServiceDefaults failed: error: no network']);
        expect(read('Shop.Web/Program.cs')).toBe(webProgram);
        expect(startup).toBeUndefined();
    });
    it('without a solution: says so', async () => {
        deps.solution = () => undefined;
        await addAspireOrchestratorSupport(webProject('Shop.Web'), deps);
        expect(ui.errors).toEqual(['No solution is currently open']);
        expect(commands).toEqual([]);
    });

    it('a library: refused, it is neither web nor worker', async () => {
        const lib = write('Shop.Lib/Shop.Lib.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        solutionProjects.push(lib);
        await addAspireOrchestratorSupport(lib, deps);
        expect(ui.infos).toEqual(['.NET Aspire orchestration is added to web and worker projects; Shop.Lib is neither.']);
        expect(commands).toEqual([]);
    });

    describe('a solution with several AppHosts or ServiceDefaults', () => {
        const appHostProject = (name: string) => {
            const file = write(`${name}/${name}.csproj`, '<Project Sdk="Aspire.AppHost.Sdk/13.0.0">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n  </PropertyGroup>\n</Project>\n');
            write(`${name}/Program.cs`, 'var builder = DistributedApplication.CreateBuilder(args);\n\nbuilder.Build().Run();\n');
            solutionProjects.push(file);
            return file;
        };
        const defaultsProject = (name: string) => {
            const file = write(`${name}/${name}.csproj`, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <IsAspireSharedProject>true</IsAspireSharedProject>\n  </PropertyGroup>\n</Project>\n');
            solutionProjects.push(file);
            return file;
        };

        it('the user picks the AppHost and the ServiceDefaults (an AppHost without AppHost.cs gets it in Program.cs)', async () => {
            appHostProject('A.AppHost');
            appHostProject('B.AppHost');
            defaultsProject('A.ServiceDefaults');
            defaultsProject('B.ServiceDefaults');
            const web = webProject('Shop.Web');

            await addAspireOrchestratorSupport(web, deps);

            // The mock picks the last of each list
            expect(ui.picks).toEqual(['A.AppHost,B.AppHost', 'A.ServiceDefaults,B.ServiceDefaults']);
            expect(commands).toEqual([
                ['add', 'Shop.Web.csproj', 'reference', 'B.ServiceDefaults.csproj'],
                ['add', 'B.AppHost.csproj', 'reference', 'Shop.Web.csproj'],
            ]);
            expect(read('B.AppHost/Program.cs')).toContain('builder.AddProject<Projects.Shop_Web>("shop-web");');
            expect(read('A.AppHost/Program.cs')).not.toContain('Shop_Web');
        });

        it('cancelling either pick changes nothing', async () => {
            const vscode = await vi.importMock<any>('vscode');
            appHostProject('A.AppHost');
            appHostProject('B.AppHost');
            defaultsProject('A.ServiceDefaults');
            defaultsProject('B.ServiceDefaults');
            const web = webProject('Shop.Web');

            vscode.window.showQuickPick.mockImplementationOnce(async () => undefined);
            await addAspireOrchestratorSupport(web, deps);
            expect(commands).toEqual([]);

            vscode.window.showQuickPick
                .mockImplementationOnce(async (items: Array<{ label: string }>) => items[0])
                .mockImplementationOnce(async () => undefined);
            await addAspireOrchestratorSupport(web, deps);
            expect(commands).toEqual([]);
            expect(read('Shop.Web/Program.cs')).toBe(webProgram);
        });
    });

    it('a failed template install: its output in an error, nothing created', async () => {
        templatesInstalled = false;
        deps.dotnet = async args => { commands.push(args); return { code: 1, output: '\nerror NU1301: Unable to load the service index\n' }; };
        ui.answers = ['Install'];

        await addAspireOrchestratorSupport(webProject('Shop.Web'), deps);

        expect(commands).toEqual([['new', 'install', 'Aspire.ProjectTemplates']]);
        expect(deps.forgetTemplates).toHaveBeenCalled();
        expect(ui.errors).toEqual(['Installing the .NET Aspire project templates failed: error NU1301: Unable to load the service index']);
    });

    it('only the AppHost is missing: one project is named in the question; a failed AppHost creation stops before enlisting', async () => {
        const defaults = write('Shop.ServiceDefaults/Shop.ServiceDefaults.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <IsAspireSharedProject>true</IsAspireSharedProject>\n  </PropertyGroup>\n</Project>\n');
        solutionProjects.push(defaults);
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];
        deps.dotnet = async args => { commands.push(args); return { code: 1, output: 'error: disk full' }; };

        await addAspireOrchestratorSupport(web, deps);

        const { showInformationMessage } = (await vi.importMock<any>('vscode')).window;
        expect(showInformationMessage.mock.calls.at(-1)[1].detail)
            .toBe('Creates the project Shop.AppHost with dotnet new and adds it to the solution, registers Shop.Web in the AppHost and references ServiceDefaults from it.');
        expect(commands).toEqual([['new', 'aspire-apphost', '-n', 'Shop.AppHost', '-o', path.join(dir, 'Shop.AppHost')]]);
        expect(ui.errors).toEqual(['Creating Shop.AppHost failed: error: disk full']);
        expect(read('Shop.Web/Program.cs')).toBe(webProgram);
        expect(startup).toBeUndefined();
    });

    it('a reference that cannot be added is an error; the rest is still done', async () => {
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];
        deps.addReference = async () => 'the project is locked';

        await addAspireOrchestratorSupport(web, deps);

        expect(ui.errors).toEqual(['The reference from Shop.Web to Shop.ServiceDefaults could not be added: the project is locked']);
        expect(read('Shop.AppHost/AppHost.cs')).toContain('builder.AddDotnetProject("shop-web", "../Shop.Web/Shop.Web.csproj");');
        // No "registered" message next to the error
        expect(ui.infos.filter(info => info.includes('is registered'))).toEqual([]);
    });

    it('a project registered already: says so', async () => {
        const web = webProject('Shop.Web');
        ui.answers = ['Add'];
        await addAspireOrchestratorSupport(web, deps);
        ui.infos = [];

        await addAspireOrchestratorSupport(web, deps);

        expect(ui.infos).toEqual(['Shop.Web was registered in Shop.AppHost already; it uses Shop.ServiceDefaults.']);
    });
});
