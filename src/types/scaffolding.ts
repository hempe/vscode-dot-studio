// Add New Scaffolded Item: the messages between the wizard (webview) and the extension. No vscode/node imports.

export type ScaffolderId =
    | 'mvcControllerEmpty' | 'mvcControllerActions' | 'mvcControllerEf'
    | 'apiControllerEmpty' | 'apiControllerActions' | 'apiControllerEf'
    | 'razorPageEmpty' | 'razorPagesEf'
    | 'identity';

/** The database providers `dotnet aspnet-codegenerator -dbProvider` knows */
export type DbProvider = 'sqlserver' | 'sqlite' | 'postgres' | 'cosmos';

export type ScaffoldCategory = 'MVC' | 'API' | 'Razor Pages' | 'Identity';

export interface ScaffolderInfo {
    readonly id: ScaffolderId;
    readonly category: ScaffoldCategory;
    /** English; the wizard shows the translation */
    readonly name: string;
    readonly description: string;
    /** Asks a name (controllers, the empty Razor page) */
    readonly needsName: boolean;
    /** Asks the model class and the DbContext (Entity Framework scaffolders) */
    readonly usesEntityFramework: boolean;
    /** Asks for views: generate them (MVC only), reference script libraries, layout */
    readonly viewOptions: 'none' | 'controller' | 'pages';
}

/** A class of the project (or a project it references) */
export interface TypeChoice {
    /** Namespace and name: `Shop.Web.Product` */
    readonly fullName: string;
    readonly name: string;
}

export interface ScaffoldInit {
    readonly projectName: string;
    /** The clicked folder relative to the project ('' for the project itself), shown in the title */
    readonly folder: string;
    readonly scaffolders: readonly ScaffolderInfo[];
    readonly models: readonly TypeChoice[];
    readonly dbContexts: readonly TypeChoice[];
    /** The name Visual Studio suggests for a new DbContext: `<RootNamespace>.Data.<Project>Context` */
    readonly newDbContextName: string;
    /** The provider the project uses already, else SQL Server */
    readonly provider: DbProvider;
    /** The pages Identity can override (`Account.Login`, ...) */
    readonly identityFiles: readonly string[];
    /** The project registers Razor Pages (`AddRazorPages` or `MapRazorPages`): Identity's pages need it */
    readonly usesRazorPages: boolean;
}

export interface ScaffoldRequest {
    readonly scaffolder: ScaffolderId;
    readonly name?: string;
    readonly model?: string;
    readonly dbContext?: string;
    /** The DbContext does not exist yet: the generator writes it, registers it in Program.cs and adds a connection string */
    readonly newDbContext?: boolean;
    readonly provider?: DbProvider;
    readonly generateViews?: boolean;
    readonly referenceScripts?: boolean;
    readonly useLayout?: boolean;
    /** A layout page; empty: the one set in `_ViewStart` */
    readonly layout?: string;
    /** Identity: the files to override; empty: all */
    readonly identityFiles?: readonly string[];
    readonly userClass?: string;
    readonly overwrite?: boolean;
}

/** Webview → extension */
export type ScaffoldWizardRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'create'; readonly request: ScaffoldRequest }
    | { readonly type: 'cancel' };

/** Extension → webview */
export type ScaffoldWizardMessage =
    | { readonly type: 'init'; readonly payload: ScaffoldInit }
    | { readonly type: 'busy'; readonly busy: boolean }
    | { readonly type: 'error'; readonly message: string };
