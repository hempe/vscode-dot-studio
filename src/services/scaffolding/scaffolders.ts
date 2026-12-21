// Visual Studio's Add New Scaffolded Item, run by `dotnet aspnet-codegenerator`: the scaffolders, their arguments and packages.
// No vscode/node imports: the wizard (webview) uses the catalogue and the name rules too.
import { DbProvider, ScaffolderId, ScaffolderInfo, ScaffoldRequest } from '../../types/scaffolding';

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

/** In Visual Studio's order and with its names */
export const SCAFFOLDERS: readonly ScaffolderInfo[] = [
    { id: 'mvcControllerEmpty', category: 'MVC', name: 'MVC Controller - Empty', description: 'An empty MVC controller.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'mvcControllerActions', category: 'MVC', name: 'MVC Controller with read/write actions', description: 'An MVC controller with actions to create, read, update, delete and list entities.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'mvcControllerEf', category: 'MVC', name: 'MVC Controller with views, using Entity Framework', description: 'An MVC controller with actions and Razor views to create, read, update, delete and list entities, using Entity Framework.', needsName: true, usesEntityFramework: true, viewOptions: 'controller' },
    { id: 'apiControllerEmpty', category: 'API', name: 'API Controller - Empty', description: 'An empty API controller.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'apiControllerActions', category: 'API', name: 'API Controller with read/write actions', description: 'An API controller with REST actions to create, read, update, delete and list entities.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'apiControllerEf', category: 'API', name: 'API Controller with actions, using Entity Framework', description: 'An API controller with REST actions to create, read, update, delete and list entities, using Entity Framework.', needsName: true, usesEntityFramework: true, viewOptions: 'none' },
    { id: 'razorPageEmpty', category: 'Razor Pages', name: 'Razor Page - Empty', description: 'An empty Razor page with its PageModel class.', needsName: true, usesEntityFramework: false, viewOptions: 'none' },
    { id: 'razorPagesEf', category: 'Razor Pages', name: 'Razor Pages using Entity Framework (CRUD)', description: 'Razor pages to create, read, update, delete and list entities (Create, Delete, Details, Edit, Index), using Entity Framework.', needsName: false, usesEntityFramework: true, viewOptions: 'pages' },
    { id: 'identity', category: 'Identity', name: 'Identity', description: 'ASP.NET Core Identity: its pages (login, register, account management) to override, with a DbContext for the users.', needsName: false, usesEntityFramework: true, viewOptions: 'none' },
];

export function scaffolder(id: ScaffolderId): ScaffolderInfo {
    return SCAFFOLDERS.find(s => s.id === id)!;
}

const isController = (id: ScaffolderId) => /Controller/.test(id);

/**
 * The arguments of `dotnet aspnet-codegenerator` for a request; `outDir` is the clicked folder relative to the project, with `/`
 * ('' for the project itself); `namespace` the folder's (RootNamespace + folders, as Add New Item and Visual Studio name it): without
 * `-namespace` the generator writes its template's `MyApp.Namespace` into controllers and pages
 */
export function codegeneratorArgs(request: ScaffoldRequest, projectPath: string, outDir: string, namespace?: string): string[] {
    const id = request.scaffolder;
    // razorpage's `-namespace` fails with "Sequence contains more than one matching element" (10.0): its long name works
    const namespaceOption = id.startsWith('razorPage') ? '--namespaceName' : '-namespace';
    const out = [...(outDir ? ['-outDir', outDir] : []), ...(namespace ? [namespaceOption, namespace] : [])];
    const ef = () => ['-m', request.model ?? '', '-dc', request.dbContext ?? '', '-dbProvider', request.provider ?? 'sqlserver'];
    const views = () => [
        ...(request.referenceScripts ? ['-scripts'] : []),
        ...(request.useLayout === false ? [] : request.layout?.trim() ? ['-l', request.layout.trim()] : ['-udl']),
    ];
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
        case 'razorPageEmpty':
            return [...base, 'razorpage', request.name ?? '', 'Empty', ...out];
        case 'razorPagesEf':
            return [...base, 'razorpage', ...ef(), ...out, ...views()];
        case 'identity':
            return [...base, 'identity', '-dc', request.dbContext ?? '', '-dbProvider', request.provider ?? 'sqlserver',
                ...(request.identityFiles?.length ? ['-fi', request.identityFiles.join(';')] : []),
                ...(request.layout?.trim() ? ['-l', request.layout.trim()] : []),
                ...(request.userClass?.trim() ? ['-u', request.userClass.trim()] : []),
                ...(request.overwrite ? ['-f'] : [])];
    }
}

/** The packages the project needs for the scaffolder, as Visual Studio adds them */
export function requiredPackages(info: ScaffolderInfo, provider: DbProvider): string[] {
    return [
        CODEGENERATION_PACKAGE,
        ...(info.usesEntityFramework ? [EF_TOOLS_PACKAGE, PROVIDER_PACKAGES[provider]] : []),
        ...(info.id === 'identity' ? IDENTITY_PACKAGES : []),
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

/**
 * The version to add: Entity Framework packages take the version of the Entity Framework Core the project has (mixed versions do not
 * restore); the others the newest stable version of the target framework's major version (CodeGeneration.Design 10 needs net10.0),
 * else the newest older one. Undefined: `dotnet add package` picks.
 */
export function packageVersion(id: string, versions: readonly string[], framework: string | undefined, referenced: readonly { id: string; version: string }[]): string | undefined {
    if (/^Microsoft\.EntityFrameworkCore\./i.test(id)) {
        const efCore = referenced.find(p => /^Microsoft\.EntityFrameworkCore(\.|$)/i.test(p.id) && /^\d/.test(p.version));
        if (efCore) {
            return efCore.version;
        }
    }
    const stable = versions.filter(v => /^\d/.test(v) && !v.includes('-')).sort(newerFirst);
    const major = /^net(\d+)\./.exec(framework ?? '')?.[1];
    if (!major) {
        return stable[0];
    }
    return stable.find(v => versionParts(v)[0] === Number(major)) ?? stable.find(v => versionParts(v)[0] < Number(major));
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
export function defaultName(id: ScaffolderId, model?: string): string {
    if (id === 'mvcControllerEf' || id === 'apiControllerEf') {
        const short = (model ?? '').split('.').pop() ?? '';
        return short ? `${pluralize(short)}Controller` : 'Controller';
    }
    if (id === 'razorPageEmpty') {
        return 'Index';
    }
    return id.startsWith('api') ? 'ValuesController' : 'HomeController';
}

export type NameProblem = 'empty' | 'identifier' | 'controllerSuffix';

/** What is wrong with a name: it becomes a class (and a file) name; a controller's ends with Controller (Visual Studio refuses others) */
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
    return undefined;
}

/** The file that opens afterwards, relative to the project (with `/`) */
export function generatedMainFile(request: ScaffoldRequest, outDir: string): string {
    const inFolder = (file: string) => outDir ? `${outDir}/${file}` : file;
    switch (request.scaffolder) {
        case 'razorPageEmpty':
            return inFolder(`${request.name}.cshtml`);
        case 'razorPagesEf':
            return inFolder('Index.cshtml');
        case 'identity':
            return 'ScaffoldingReadMe.txt';
        default:
            return inFolder(`${request.name}.cs`);
    }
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
