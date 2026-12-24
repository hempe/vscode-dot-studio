import { MessageSchema, is } from './messageSchema';

// OpenAPI references: the settings of Visual Studio's OpenAPI dialog and the messages between the form (webview) and
// the extension. No vscode/node imports: the webview uses this file too.

/** The code generators of Visual Studio's "Code generation language": C# and TypeScript, both NSwag */
export const OPENAPI_CODE_GENERATORS = ['NSwagCSharp', 'NSwagTypeScript'] as const;

export interface OpenApiSettings {
    /** `Namespace`; empty: the project's RootNamespace */
    readonly namespace: string;
    /** `ClassName`; empty: NSwag's `<file>Client` */
    readonly className: string;
    /** `CodeGenerator` */
    readonly codeGenerator: string;
    /** `Options`, passed to NSwag (`/GenerateClientInterfaces:true /JsonLibrary:SystemTextJson`) */
    readonly options: string;
}

export const DEFAULT_OPENAPI_SETTINGS: OpenApiSettings = { namespace: '', className: '', codeGenerator: 'NSwagCSharp', options: '' };

export type OpenApiSourceKind = 'url' | 'file';

export interface OpenApiSource {
    readonly kind: OpenApiSourceKind;
    /** The URL, or the file's path */
    readonly value: string;
}

export interface OpenApiFormInit {
    /** Add a new reference, or Configure an existing one (its source cannot change) */
    readonly mode: 'add' | 'configure';
    readonly projectName: string;
    /** Configure: the document's file name */
    readonly documentName?: string;
    readonly source: OpenApiSource;
    readonly settings: OpenApiSettings;
}

/** Extension → form */
export type OpenApiFormMessage =
    | { readonly type: 'init'; readonly payload: OpenApiFormInit }
    | { readonly type: 'browsed'; readonly path: string }
    | { readonly type: 'busy'; readonly busy: boolean }
    | { readonly type: 'error'; readonly message: string };

/** Form → extension */
export type OpenApiFormRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'browse' }
    | { readonly type: 'save'; readonly source: OpenApiSource; readonly settings: OpenApiSettings }
    | { readonly type: 'cancel' };

/** The form's requests as `OpenApiReferencePanel` checks them where they arrive (see messageSchema.ts) */
export const openApiFormRequests: MessageSchema<OpenApiFormRequest> = {
    ready: {},
    browse: {},
    save: {
        source: is.object<OpenApiSource>({ kind: is.literal('url', 'file'), value: is.string }),
        settings: is.object<OpenApiSettings>({ namespace: is.string, className: is.string, codeGenerator: is.string, options: is.string }),
    },
    cancel: {},
};

/** A C# identifier, or NSwag's `{controller}` placeholder in it (`{controller}Client`, one class per tag) */
export function isValidClassName(value: string): boolean {
    const name = value.trim();
    return name === '' || /^[A-Za-z_{][A-Za-z0-9_{}]*$/.test(name) && name.replace(/\{controller\}/g, 'X').match(/^[A-Za-z_][A-Za-z0-9_]*$/) !== null;
}

/** An http(s) URL */
export function isHttpUrl(value: string): boolean {
    return /^https?:\/\/\S+$/i.test(value.trim());
}
