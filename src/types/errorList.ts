import { MessageSchema, is } from './messageSchema';

/** One row of the Error List */
export interface ErrorListRow {
    readonly id: string;
    readonly severity: 'error' | 'warning' | 'info';
    readonly code?: string;
    /** Documentation of the code */
    readonly codeUrl?: string;
    readonly message: string;
    readonly project: string;
    /** Relative to the project */
    readonly file: string;
    readonly filePath: string;
    /** 1-based */
    readonly line: number;
    readonly column: number;
}

export interface ErrorListSummary {
    readonly errors: number;
    readonly warnings: number;
    readonly infos: number;
}

/** Which severities are shown; the same settings drive the Solution Explorer markers */
export interface ErrorListFilter {
    readonly errors: boolean;
    readonly warnings: boolean;
    readonly infos: boolean;
}

/** `webviewSection` of the rows' `data-vscode-context`, which their native context menu (`webview/context`, core/contextMenus.ts) is for */
export const ERROR_LIST_ROW_SECTION = 'errorListRow';

/** `data-vscode-context` of a row: what its context menu offers and which row it is */
export interface ErrorListRowContext {
    readonly webviewSection: typeof ERROR_LIST_ROW_SECTION;
    readonly errorListRowId: string;
    /** The row has a help link: Show Error Help is offered */
    readonly errorListHasHelp: boolean;
    /** No Cut, Copy and Paste of VS Code's own: the menu has its own Copy */
    readonly preventDefaultContextMenuItems: true;
}

/** Extension → webview */
export type ErrorListMessage =
    | { readonly type: 'rows'; readonly rows: ErrorListRow[]; readonly filter: ErrorListFilter; readonly summary: ErrorListSummary; readonly hasSolution: boolean; /** Name of the node the list is narrowed to */ readonly scope?: string; /** The severity of the node's problems it is narrowed to (the hint's count link, #93) */ readonly scopeSeverity?: ErrorListRow['severity'] }
    /** Copy of the context menu: the webview answers with `copyText` (its selected text, or the row) */
    | { readonly type: 'copy'; readonly rowId?: string };

/** Webview → extension */
export type ErrorListRequest =
    | { readonly type: 'ready' }
    | { readonly type: 'clearScope' }
    | { readonly type: 'open'; readonly filePath: string; readonly line: number; readonly column: number }
    | { readonly type: 'toggle'; readonly severity: keyof ErrorListFilter }
    | { readonly type: 'openUrl'; readonly url: string }
    /** What Copy puts on the clipboard */
    | { readonly type: 'copyText'; readonly text: string };

/** The view's requests as `ErrorListViewProvider` checks them where they arrive (see messageSchema.ts) */
export const errorListRequests: MessageSchema<ErrorListRequest> = {
    ready: {},
    clearScope: {},
    open: { filePath: is.string, line: is.number, column: is.number },
    toggle: { severity: is.literal('errors', 'warnings', 'infos') },
    openUrl: { url: is.string },
    copyText: { text: is.string },
};
