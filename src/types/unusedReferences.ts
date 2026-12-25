import { MessageSchema, is } from './messageSchema';

/** Messages of the Remove Unused References tab; browser-safe (no vscode, no Node imports) */

export type UnusedReferenceKind = 'package' | 'project';
export type UnusedReferenceAction = 'remove' | 'keep';

/** A reference of the project file its code does not use, as the dialog lists it */
export interface UnusedReferenceRow {
    /** The row's key: kind and name (`package:Humanizer.Core`, `project:Lib`) */
    id: string;
    /** The package id or the project's name */
    name: string;
    kind: UnusedReferenceKind;
    /** What the dialog proposes: Remove, or Keep when the build may need it (then `reason` says why) */
    action: UnusedReferenceAction;
    /** Why it is kept by default, in the user's language */
    reason?: string;
}

export interface UnusedReferencesState {
    projectName: string;
    rows: UnusedReferenceRow[];
}

export type UnusedReferencesRequest =
    | { type: 'ready' }
    /** Apply: removes the references whose id is listed from the project file */
    | { type: 'apply'; remove: string[] }
    | { type: 'cancel' };

export type UnusedReferencesMessage =
    | { type: 'state'; state: UnusedReferencesState }
    | { type: 'error'; message: string };

/** The tab's requests as the panel checks them where they arrive (see messageSchema.ts) */
export const unusedReferencesRequests: MessageSchema<UnusedReferencesRequest> = {
    ready: {},
    apply: { remove: is.array(is.string) },
    cancel: {},
};
