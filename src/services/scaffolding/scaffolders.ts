// Visual Studio's Add New Scaffolded Item, run by `dotnet aspnet-codegenerator`: the scaffolders, their arguments and packages.
// No vscode/node imports: the wizard (webview) uses the catalogue and the name rules too.
import { DbProvider, ProjectFeatures, ScaffolderId, ScaffolderInfo, ScaffoldRequest, ScaffoldTemplate } from '../../types/scaffolding';

/** The tool's package and the command `dotnet <command>` runs (local tool manifest or global) */
export const CODEGENERATOR_TOOL = 'dotnet-aspnet-codegenerator';
export const CODEGENERATOR_COMMAND = 'aspnet-codegenerator';
export const CODEGENERATION_PACKAGE = 'Microsoft.VisualStudio.Web.CodeGeneration.Design';
export const EF_TOOLS_PACKAGE = 'Microsoft.EntityFrameworkCore.Tools';

export const PROVIDER_PACKAGES: Readonly<Record<DbProvider, string>> = {
    sqlserver: 'Microsoft.EntityFrameworkCore.SqlServer',
    sqlite: 'Microsoft.EntityFrameworkCore.Sqlite',
    postgres: 'Npgsql.EntityFrameworkCore.PostgreSQL',
    cosmos: 'Microsoft.EntityFrameworkCore.Cosmos',
};

/** Names as Visual Studio's dialog shows them (product names, not translated) */
export const PROVIDER_NAMES: Readonly<Record<DbProvider, string>> = {
    sqlserver: 'SQL Server',
    sqlite: 'SQLite',
    postgres: 'PostgreSQL',
    cosmos: 'Azure Cosmos DB',
};

const IDENTITY_PACKAGES = ['Microsoft.AspNetCore.Identity.UI', 'Microsoft.AspNetCore.Identity.EntityFrameworkCore'];
/** `minimalapi -o` refuses without it ("Install the following packages ...: Microsoft.AspNetCore.OpenApi") */
const OPENAPI_PACKAGE = 'Microsoft.AspNetCore.OpenApi';
/** What the generated Razor components use: QuickGrid over EF (`AddQuickGridEntityFrameworkAdapter`) and the database developer page */
const BLAZOR_PACKAGES = ['Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter', 'Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore'];

/** Where `aspnet-codegenerator blazor` writes, whatever `-outDir` says (10.0): `Components/Pages/<Model>Pages` */
export const BLAZOR_GENERATED_FOLDER = 'Components/Pages';

/** In Visual Studio's order and with its names */
export const SCAFFOLDERS: readonly ScaffolderInfo[] = [
    { id: 'mvcControllerEmpty', category: 'MVC', name: 'MVC Controller - Empty', description: 'An empty MVC controller.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'mvcControllerActions', category: 'MVC', name: 'MVC Controller with read/write actions', description: 'An MVC controller with actions to create, read, update, delete and list entities.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'mvcControllerEf', category: 'MVC', name: 'MVC Controller with views, using Entity Framework', description: 'An MVC controller with actions and Razor views to create, read, update, delete and list entities, using Entity Framework.', needsName: true, usesEntityFramework: true, viewOptions: 'controller' },
    { id: 'razorViewEmpty', category: 'MVC', name: 'Razor View - Empty', description: 'An empty Razor view for an MVC controller, or a partial view.', needsName: true, usesEntityFramework: false, viewOptions: 'view', requires: 'mvc' },
    { id: 'razorView', category: 'MVC', name: 'Razor View', description: 'A Razor view for a model class: a form to create, delete or edit it, its details, or a list.', needsName: true, usesEntityFramework: false, viewOptions: 'view', needsModel: true, optionalDbContext: true, templates: ['Create', 'Delete', 'Details', 'Edit', 'List'], requires: 'mvc' },
    { id: 'apiControllerEmpty', category: 'API', name: 'API Controller - Empty', description: 'An empty API controller.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'apiControllerActions', category: 'API', name: 'API Controller with read/write actions', description: 'An API controller with REST actions to create, read, update, delete and list entities.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'apiControllerEf', category: 'API', name: 'API Controller with actions, using Entity Framework', description: 'An API controller with REST actions to create, read, update, delete and list entities, using Entity Framework.', needsName: true, usesEntityFramework: true, viewOptions: 'none' },
    { id: 'minimalApi', category: 'API', name: 'API with read/write endpoints', description: 'A static class with minimal API endpoints to create, read, update, delete and list entities, mapped in Program.cs.', needsName: true, usesEntityFramework: false, viewOptions: 'none', needsModel: true, openApi: true },
    { id: 'minimalApiEf', category: 'API', name: 'API with read/write endpoints, using Entity Framework', description: 'A static class with minimal API endpoints to create, read, update, delete and list entities, using Entity Framework, mapped in Program.cs.', needsName: true, usesEntityFramework: true, viewOptions: 'none', openApi: true },
    { id: 'razorPageEmpty', category: 'Razor Pages', name: 'Razor Page - Empty', description: 'An empty Razor page with its PageModel class.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'razorPagesEf', category: 'Razor Pages', name: 'Razor Pages using Entity Framework (CRUD)', description: 'Razor pages to create, read, update, delete and list entities (Create, Delete, Details, Edit, Index), using Entity Framework.', needsName: false, usesEntityFramework: true, viewOptions: 'pages' },
    { id: 'razorComponentEmpty', category: 'Razor Component', name: 'Razor Component', description: 'An empty Razor component.', needsName: true, usesEntityFramework: false, viewOptions: 'none', requires: 'blazor' },
    { id: 'razorComponentsEf', category: 'Razor Component', name: 'Razor Components using Entity Framework (CRUD)', description: 'Razor components to create, read, update, delete and list entities (Create, Delete, Details, Edit, Index), using Entity Framework and QuickGrid.', needsName: false, usesEntityFramework: true, viewOptions: 'none', templates: ['CRUD', 'Create', 'Delete', 'Details', 'Edit', 'List'], requires: 'blazor' },
    { id: 'identity', category: 'Identity', name: 'Identity', description: 'ASP.NET Core Identity: its pages (login, register, account management) to override, with a DbContext for the users.', needsName: false, usesEntityFramework: true, viewOptions: 'none' },
];

/** The scaffolders Visual Studio offers in a project: Razor views with MVC, Razor components with Blazor, the others in every web project */
export function availableScaffolders(features: ProjectFeatures): ScaffolderInfo[] {
    return SCAFFOLDERS.filter(s => !s.requires || features[s.requires]);
}

export function scaffolder(id: ScaffolderId): ScaffolderInfo {
    return SCAFFOLDERS.find(s => s.id === id)!;
}

const isController = (id: ScaffolderId) => /Controller/.test(id);

/** The short name of a model class: `Shop.Web.Product` → `Product` */
const shortName = (model: string | undefined) => (model ?? '').split('.').pop() ?? '';

/** The generator's template name: Visual Studio's List is the blazor generator's Index */
const blazorTemplate = (template: ScaffoldTemplate | undefined) => template === 'List' ? 'Index' : template ?? 'CRUD';

/** The Razor components the blazor generator writes for a template */
export function blazorTemplateFiles(template: ScaffoldTemplate | undefined): string[] {
    return template === 'CRUD' || !template ? ['Create', 'Delete', 'Details', 'Edit', 'Index'].map(page => `${page}.razor`) : [`${blazorTemplate(template)}.razor`];
}

/** The folder of the generated components: `<Model>Pages` */
export function blazorPagesFolder(model: string | undefined): string {
    return `${shortName(model)}Pages`;
}

/**
 * The arguments of `dotnet aspnet-codegenerator` for a request; `outDir` is the clicked folder relative to the project, with `/`
 * ('' for the project itself); `namespace` the folder's (RootNamespace + folders, as Add New Item and Visual Studio name it): without
 * `-namespace` the generator writes its template's `MyApp.Namespace` into controllers and pages. The empty Razor component is
 * `dotnet new razorcomponent` (what the generator's blazor Empty runs, which cannot name the component).
 */
export function codegeneratorArgs(request: ScaffoldRequest, projectPath: string, outDir: string, namespace?: string): string[] {
    const id = request.scaffolder;
    // razorpage's `-namespace` fails with "Sequence contains more than one matching element" (10.0): its long name works
    const namespaceOption = id.startsWith('razorPage') ? '--namespaceName' : '-namespace';
    const folder = outDir ? ['-outDir', outDir] : [];
    const out = [...folder, ...(namespace ? [namespaceOption, namespace] : [])];
    const ef = () => ['-m', request.model ?? '', '-dc', request.dbContext ?? '', '-dbProvider', request.provider ?? 'sqlserver'];
    const layout = () => request.useLayout === false ? [] : request.layout?.trim() ? ['-l', request.layout.trim()] : ['-udl'];
    const views = () => [...(request.referenceScripts ? ['-scripts'] : []), ...layout()];
    const base = [CODEGENERATOR_COMMAND, '-p', projectPath];
    switch (id) {
        case 'mvcControllerEmpty':
        case 'mvcControllerActions':
        case 'apiControllerEmpty':
        case 'apiControllerActions':
            return [...base, 'controller', ...(id.startsWith('api') ? ['-api'] : []), '-name', request.name ?? '', ...(id.endsWith('Actions') ? ['-actions'] : []), ...out];
        case 'mvcControllerEf':
            return [...base, 'controller', '-name', request.name ?? '', ...ef(), ...out, ...(request.generateViews === false ? ['-nv'] : views())];
        case 'apiControllerEf':
            return [...base, 'controller', '-api', '-name', request.name ?? '', ...ef(), ...out];
        // A view has no namespace: the view generator's -namespace is the controller's
        case 'razorViewEmpty':
            return [...base, 'view', request.name ?? '', 'Empty', ...folder, ...(request.partialView ? ['-partial'] : layout())];
        case 'razorView':
            return [...base, 'view', request.name ?? '', request.template ?? 'Details', '-m', request.model ?? '',
                ...(request.dbContext?.trim() ? ['-dc', request.dbContext.trim(), '-dbProvider', request.provider ?? 'sqlserver'] : []),
                ...folder, ...(request.referenceScripts ? ['-scripts'] : []), ...(request.partialView ? ['-partial'] : layout())];
        case 'minimalApi':
        case 'minimalApiEf':
            return [...base, 'minimalapi', '-e', request.name ?? '', ...(id === 'minimalApiEf' ? ef() : ['-m', request.model ?? '']), ...out, ...(request.openApi ? ['-o'] : [])];
        case 'razorPageEmpty':
            return [...base, 'razorpage', request.name ?? '', 'Empty', ...out];
        case 'razorPagesEf':
            return [...base, 'razorpage', ...ef(), ...out, ...views()];
        // The generator writes into Components/Pages whatever -outDir says; Razor gives the components the namespace of their folder
        case 'razorComponentsEf':
            return [...base, 'blazor', blazorTemplate(request.template), ...ef()];
        case 'razorComponentEmpty':
            return ['new', 'razorcomponent', '-n', request.name ?? '', '-o', outDir || '.'];
        case 'identity':
            return [...base, 'identity', '-dc', request.dbContext ?? '', '-dbProvider', request.provider ?? 'sqlserver',
                ...(request.identityFiles?.length ? ['-fi', request.identityFiles.join(';')] : []),
                ...(request.layout?.trim() ? ['-l', request.layout.trim()] : []),
                ...(request.userClass?.trim() ? ['-u', request.userClass.trim()] : []),
                ...(request.overwrite ? ['-f'] : [])];
    }
}

/** Whether the scaffolder runs `dotnet aspnet-codegenerator` (the empty Razor component is `dotnet new`) */
export const runsCodeGenerator = (id: ScaffolderId) => id !== 'razorComponentEmpty';

/** The packages the project needs for the request, as Visual Studio adds them */
export function requiredPackages(request: ScaffoldRequest): string[] {
    const info = scaffolder(request.scaffolder);
    if (!runsCodeGenerator(info.id)) {
        return [];
    }
    const provider = request.provider ?? 'sqlserver';
    const entityFramework = info.usesEntityFramework || (!!info.optionalDbContext && !!request.dbContext?.trim());
    return [
        CODEGENERATION_PACKAGE,
        ...(entityFramework ? [EF_TOOLS_PACKAGE, PROVIDER_PACKAGES[provider]] : []),
        ...(info.id === 'identity' ? IDENTITY_PACKAGES : []),
        ...(info.openApi && request.openApi ? [OPENAPI_PACKAGE] : []),
        ...(info.id === 'razorComponentsEf' ? BLAZOR_PACKAGES : []),
    ];
}

/** The database provider of the referenced packages */
export function providerOf(packageIds: readonly string[]): DbProvider | undefined {
    const ids = packageIds.map(id => id.toLowerCase());
    return (Object.keys(PROVIDER_PACKAGES) as DbProvider[]).find(provider => ids.includes(PROVIDER_PACKAGES[provider].toLowerCase()));
}

const versionParts = (version: string) => version.split(/[.-]/).slice(0, 4).map(part => parseInt(part, 10) || 0);
const newerFirst = (a: string, b: string) => {
    const [x, y] = [versionParts(a), versionParts(b)];
    for (let i = 0; i < 4; i++) {
        if ((x[i] ?? 0) !== (y[i] ?? 0)) {
            return (y[i] ?? 0) - (x[i] ?? 0);
        }
    }
    return 0;
};

/** Packages built on Entity Framework Core: providers (Npgsql.EntityFrameworkCore.PostgreSQL), Identity's, QuickGrid's adapter, the database developer page */
const dependsOnEfCore = (id: string) => /EntityFrameworkCore|EntityFrameworkAdapter/i.test(id);

/** The newest stable version of `major`, else the newest older one */
const newestOfMajor = (stable: readonly string[], major: number) =>
    stable.find(v => versionParts(v)[0] === major) ?? stable.find(v => versionParts(v)[0] < major);

/**
 * The version to add: Entity Framework packages take the version of the Entity Framework Core the project has (mixed versions do not
 * restore), the other packages built on it the newest version of that EF Core's major (Identity.EntityFrameworkCore 11 would bring
 * EF Core 11 into a project on EF Core 10, #203); the others the newest stable version of the target framework's major version
 * (CodeGeneration.Design 10 needs net10.0), else the newest older one. Undefined: `dotnet add package` picks.
 */
export function packageVersion(id: string, versions: readonly string[], framework: string | undefined, referenced: readonly { id: string; version: string }[]): string | undefined {
    const stable = versions.filter(v => /^\d/.test(v) && !v.includes('-')).sort(newerFirst);
    if (dependsOnEfCore(id)) {
        const efCore = referenced.find(p => /^Microsoft\.EntityFrameworkCore(\.|$)/i.test(p.id) && /^\d/.test(p.version));
        if (efCore) {
            return /^Microsoft\.EntityFrameworkCore\./i.test(id) ? efCore.version : newestOfMajor(stable, versionParts(efCore.version)[0]);
        }
    }
    const major = /^net(\d+)\./.exec(framework ?? '')?.[1];
    if (!major) {
        return stable[0];
    }
    return newestOfMajor(stable, Number(major));
}

/** The plural the generator uses for controller names: Product → Products, Category → Categories */
export function pluralize(name: string): string {
    if (/[^aeiou]y$/i.test(name)) {
        return name.slice(0, -1) + 'ies';
    }
    if (/(s|x|z|ch|sh)$/i.test(name)) {
        return name + 'es';
    }
    return name + 's';
}

/** The name the wizard suggests, as Visual Studio does */
export function defaultName(id: ScaffolderId, model?: string, template?: ScaffoldTemplate): string {
    const short = shortName(model);
    switch (id) {
        case 'mvcControllerEf':
        case 'apiControllerEf':
            return short ? `${pluralize(short)}Controller` : 'Controller';
        case 'razorPageEmpty':
        case 'razorViewEmpty':
            return 'Index';
        case 'razorView':
            return !template || template === 'List' ? 'Index' : template;
        case 'minimalApi':
        case 'minimalApiEf':
            return `${short}Endpoints`;
        case 'razorComponentEmpty':
            return 'Component';
        default:
            return id.startsWith('api') ? 'ValuesController' : 'HomeController';
    }
}

export type NameProblem = 'empty' | 'identifier' | 'controllerSuffix' | 'componentCase';

/**
 * What is wrong with a name: it becomes a class (and a file) name; a controller's ends with Controller (Visual Studio refuses others);
 * a component's starts with an uppercase letter (Razor reads a lowercase tag as HTML)
 */
export function nameProblem(id: ScaffolderId, name: string): NameProblem | undefined {
    const trimmed = name.trim();
    if (!trimmed) {
        return 'empty';
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
        return 'identifier';
    }
    if (isController(id) && (!trimmed.endsWith('Controller') || trimmed === 'Controller')) {
        return 'controllerSuffix';
    }
    if (id === 'razorComponentEmpty' && !/^[A-Z]/.test(trimmed)) {
        return 'componentCase';
    }
    return undefined;
}

const inFolder = (outDir: string, file: string) => outDir ? `${outDir}/${file}` : file;

/** The file that opens afterwards, relative to the project (with `/`) */
export function generatedMainFile(request: ScaffoldRequest, outDir: string): string {
    switch (request.scaffolder) {
        case 'razorPageEmpty':
        case 'razorViewEmpty':
        case 'razorView':
            return inFolder(outDir, `${request.name}.cshtml`);
        case 'razorPagesEf':
            return inFolder(outDir, 'Index.cshtml');
        case 'razorComponentEmpty':
            return inFolder(outDir, `${request.name}.razor`);
        case 'razorComponentsEf': {
            const files = blazorTemplateFiles(request.template);
            return inFolder(outDir, `${blazorPagesFolder(request.model)}/${files.includes('Index.razor') ? 'Index.razor' : files[0]}`);
        }
        case 'identity':
            return 'ScaffoldingReadMe.txt';
        default:
            return inFolder(outDir, `${request.name}.cs`);
    }
}

/** The files that must not exist before the scaffolder runs, relative to the project (with `/`) */
export function generatedFiles(request: ScaffoldRequest, outDir: string): string[] {
    if (request.scaffolder === 'razorComponentsEf') {
        return blazorTemplateFiles(request.template).map(file => inFolder(outDir, `${blazorPagesFolder(request.model)}/${file}`));
    }
    return request.scaffolder === 'identity' ? [] : [generatedMainFile(request, outDir)];
}

/**
 * Why the generator failed, or undefined when it worked. It exits with 0 when a generator fails (a missing package, a model it cannot
 * find): its message is the line above the stack trace. A failed build exits with 1: the first compiler error.
 */
export function scaffoldFailure(exitCode: number, output: string): string | undefined {
    const lines = output.split(/\r?\n/);
    const stack = lines.findIndex(line => /^\s+at Microsoft\.(VisualStudio\.Web\.CodeGeneration|Extensions\.CommandLineUtils)/.test(line));
    if (stack >= 0) {
        const reason = lines.slice(0, stack).reverse().find(line => line.trim());
        return reason?.trim() ?? lines[stack].trim();
    }
    if (exitCode === 0) {
        return undefined;
    }
    const meaningful = lines.map(line => line.trim()).filter(line => line && !/^RunTime \d/.test(line));
    return meaningful.find(line => /: error [A-Z]+\d+/.test(line)) ?? meaningful[meaningful.length - 1] ?? `exit code ${exitCode}`;
}

/** The Identity pages that can be overridden (`dotnet aspnet-codegenerator identity --listFiles`, 10.0) */
export const IDENTITY_FILES: readonly string[] = [
    'Account._StatusMessage', 'Account.AccessDenied', 'Account.ConfirmEmail', 'Account.ConfirmEmailChange', 'Account.ExternalLogin',
    'Account.ForgotPassword', 'Account.ForgotPasswordConfirmation', 'Account.Lockout', 'Account.Login', 'Account.LoginWith2fa',
    'Account.LoginWithRecoveryCode', 'Account.Logout', 'Account.Manage._Layout', 'Account.Manage._ManageNav', 'Account.Manage._StatusMessage',
    'Account.Manage.ChangePassword', 'Account.Manage.DeletePersonalData', 'Account.Manage.Disable2fa', 'Account.Manage.DownloadPersonalData',
    'Account.Manage.Email', 'Account.Manage.EnableAuthenticator', 'Account.Manage.ExternalLogins', 'Account.Manage.GenerateRecoveryCodes',
    'Account.Manage.Index', 'Account.Manage.PersonalData', 'Account.Manage.ResetAuthenticator', 'Account.Manage.SetPassword',
    'Account.Manage.ShowRecoveryCodes', 'Account.Manage.TwoFactorAuthentication', 'Account.Register', 'Account.RegisterConfirmation',
    'Account.ResendEmailConfirmation', 'Account.ResetPassword', 'Account.ResetPasswordConfirmation',
];
