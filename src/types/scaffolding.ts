// Add New Scaffolded Item: the messages between the wizard (webview) and the extension. No vscode/node imports.
import { MessageSchema, is } from './messageSchema';

export type ScaffolderId =
    | 'mvcControllerEmpty' | 'mvcControllerActions' | 'mvcControllerEf' | 'razorViewEmpty' | 'razorView'
    | 'apiControllerEmpty' | 'apiControllerActions' | 'apiControllerEf' | 'minimalApi' | 'minimalApiEf'
    | 'razorPageEmpty' | 'razorPagesEf'
    | 'razorComponentEmpty' | 'razorComponentsEf'
    | 'identity';

/** The template of Razor View and Razor Components using Entity Framework, as Visual Studio's dialogs name them */
export type ScaffoldTemplate = 'CRUD' | 'Create' | 'Delete' | 'Details' | 'Edit' | 'List';

/** The database providers `dotnet aspnet-codegenerator -dbProvider` knows */
export type DbProvider = 'sqlserver' | 'sqlite' | 'postgres' | 'cosmos';

export type ScaffoldCategory = 'MVC' | 'API' | 'Razor Pages' | 'Razor Component' | 'Identity';

export interface ScaffolderInfo {
    readonly id: ScaffolderId;
    readonly category: ScaffoldCategory;
    /** English; the wizard shows the translation */
    readonly name: string;
    readonly description: string;
    /** Asks a name (controllers, the empty Razor page, views, endpoints classes, components) */
    readonly needsName: boolean;
    /** Asks the model class and the DbContext (Entity Framework scaffolders) */
    readonly usesEntityFramework: boolean;
    /** Asks for views: generate them (MVC only), reference script libraries, layout; `view`: also a partial view */
    readonly viewOptions: 'none' | 'controller' | 'pages' | 'view';
    /** Asks a model class without Entity Framework (Razor View, API with read/write endpoints) */
    readonly needsModel?: boolean;
    /** Offers a DbContext that may stay empty (Razor View) */
    readonly optionalDbContext?: boolean;
    /** The templates to choose from (Razor View, Razor Components using Entity Framework) */
    readonly templates?: readonly ScaffoldTemplate[];
    /** Asks Enable OpenAPI (the minimal API endpoints) */
    readonly openApi?: boolean;
    /** Offered only in projects with MVC (Razor views) or Blazor (Razor components), as Visual Studio does */
    readonly requires?: 'mvc' | 'blazor';
}

/** What decides which scaffolders a project gets */
export interface ProjectFeatures {
    /** Controllers with views: `AddControllersWithViews`, `AddMvc`, a controller route, or a Views folder */
    readonly mvc: boolean;
    /** Razor components: `AddRazorComponents`, `AddServerSideBlazor`, `MapRazorComponents` or `MapBlazorHub` */
    readonly blazor: boolean;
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
    /** Razor View, Razor Components using Entity Framework */
    readonly template?: ScaffoldTemplate;
    /** Razor views: a partial view (no layout) */
    readonly partialView?: boolean;
    /** The minimal API endpoints: Enable OpenAPI */
    readonly openApi?: boolean;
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

/** The wizard's requests as `ScaffoldWizardPanel` checks them where they arrive (see messageSchema.ts) */
export const scaffoldWizardRequests: MessageSchema<ScaffoldWizardRequest> = {
    ready: {},
    create: { request: is.object<{ scaffolder: string }>({ scaffolder: is.string }) },
    cancel: {},
};
