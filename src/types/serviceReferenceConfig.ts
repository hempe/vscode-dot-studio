// Configure Service Reference: the messages between the dialog (webview) and the extension. No vscode/node imports.
import type { ReusableReference, ServiceReferenceSettings } from '../services/serviceReferences/serviceReferenceOptions';

export interface ServiceReferenceConfigInit {
    /** The reference's folder name under Connected Services */
    readonly name: string;
    readonly projectName: string;
    readonly settings: ServiceReferenceSettings;
    /** The project's references svcutil can reuse types from, and those the reference lists already */
    readonly reusable: readonly ReusableReference[];
}

/** Extension → dialog */
export type ServiceReferenceConfigMessage =
    | { readonly type: 'init'; readonly payload: ServiceReferenceConfigInit }
    | { readonly type: 'browsed'; readonly path: string }
    | { readonly type: 'busy'; readonly busy: boolean }
    | { readonly type: 'error'; readonly message: string };

/** Dialog → extension */
export type ServiceReferenceConfigRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'browse' }
    | { readonly type: 'save'; readonly settings: ServiceReferenceSettings }
    | { readonly type: 'cancel' };
