import type { NuGetPackage } from './nuget';
import { MessageSchema, is } from './messageSchema';

/** Messages of the Manage .NET Tools tab (`webview/nuget-view/ToolsApp.tsx` ⇄ `providers/DotnetToolsPanel.ts`) */

/** `local`: in the repository's tool manifest; `global`: installed for the user (`-g`) */
export type ToolScope = 'local' | 'global';

/** A tool as the lists show it: `currentVersion` is the installed version (Installed, Updates) or the newest (Browse) */
export interface ToolRow extends NuGetPackage {
    /** Installed tools: where */
    readonly scope?: ToolScope;
    readonly commands?: string[];
    /** Local tools: restored on this machine */
    readonly restored?: boolean;
    /** Local tools: the manifest that lists it */
    readonly manifest?: string;
    /** The README on nuget.org (only when nuget.org is a source) */
    readonly readmeUrl?: string;
}

export interface DotnetToolsState {
    /** The repository's folder: a new tool manifest goes there */
    readonly repository: string;
    /** The tool manifests found from the solution's folder upwards, nearest first */
    readonly manifests: string[];
    readonly installed: ToolRow[];
    /** The enabled package sources, for the source list of Browse */
    readonly sources: string[];
    /** False while the package details (descriptions, versions for Updates) are still being read */
    readonly complete: boolean;
}

export type DotnetToolsRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'refresh' }
    | { readonly type: 'search'; readonly query: string; readonly source: string; readonly requestId: number }
    | { readonly type: 'install'; readonly id: string; readonly version?: string; readonly scope: ToolScope }
    | { readonly type: 'update'; readonly id: string; readonly version?: string; readonly scope: ToolScope; readonly from: string }
    | { readonly type: 'uninstall'; readonly id: string; readonly scope: ToolScope }
    | { readonly type: 'restore' }
    | { readonly type: 'commands'; readonly id: string; readonly version: string; readonly source?: string }
    | { readonly type: 'openManifest'; readonly path: string };

export type DotnetToolsMessage =
    | { readonly type: 'state'; readonly state: DotnetToolsState }
    | { readonly type: 'searchResults'; readonly requestId: number; readonly results: ToolRow[]; readonly error?: string }
    | { readonly type: 'commands'; readonly id: string; readonly version: string; readonly commands: string[] }
    | { readonly type: 'busy'; readonly busy: boolean }
    | { readonly type: 'error'; readonly message: string };

const toolScope = is.literal('local', 'global');

/** The tab's requests as `DotnetToolsPanel` checks them where they arrive (see messageSchema.ts) */
export const dotnetToolsRequests: MessageSchema<DotnetToolsRequest> = {
    ready: {},
    refresh: {},
    search: { query: is.string, source: is.string, requestId: is.number },
    install: { id: is.string, version: is.optional(is.string), scope: toolScope },
    update: { id: is.string, version: is.optional(is.string), scope: toolScope, from: is.string },
    uninstall: { id: is.string, scope: toolScope },
    restore: {},
    commands: { id: is.string, version: is.string, source: is.optional(is.string) },
    openManifest: { path: is.string },
};
