import { MessageSchema, is } from './messageSchema';
import type { DbObject, EfProvider, ReverseEngineerOptions } from './efptConfig';

/** What the Reverse Engineer wizard starts with */
export interface ReverseEngineerInit {
    readonly projectName: string;
    /** The configuration file the wizard writes (`efpt.config.json`, or the one picked) */
    readonly configFile: string;
    /** The file exists: its choices are filled in */
    readonly existing: boolean;
    /** The connection of the last run on this machine, else the provider of the project's packages */
    readonly provider: EfProvider;
    readonly connectionString: string;
    readonly options: ReverseEngineerOptions;
    /** The objects the file selects */
    readonly selection: readonly DbObject[];
}

export type ReverseEngineerRequest =
    | { readonly type: 'ready' }
    /** SQLite: pick the database file */
    | { readonly type: 'browse' }
    /** Read the objects of the database */
    | { readonly type: 'connect'; readonly provider: EfProvider; readonly connectionString: string }
    | { readonly type: 'generate'; readonly provider: EfProvider; readonly connectionString: string; readonly objects: readonly DbObject[]; readonly options: ReverseEngineerOptions }
    | { readonly type: 'cancel' };

export type ReverseEngineerMessage =
    | { readonly type: 'init'; readonly payload: ReverseEngineerInit }
    /** The connection string for the SQLite file picked */
    | { readonly type: 'browsed'; readonly connectionString: string }
    | { readonly type: 'objects'; readonly objects: readonly DbObject[]; readonly contextName: string }
    | { readonly type: 'busy'; readonly busy: boolean }
    | { readonly type: 'error'; readonly message: string };

const provider = is.literal('sqlserver', 'sqlite', 'postgres');

/** The wizard's requests as `ReverseEngineerPanel` checks them where they arrive (see messageSchema.ts) */
export const reverseEngineerRequests: MessageSchema<ReverseEngineerRequest> = {
    ready: {},
    browse: {},
    connect: { provider, connectionString: is.string },
    generate: { provider, connectionString: is.string, objects: is.array(is.anyObject), options: is.anyObject },
    cancel: {},
};
