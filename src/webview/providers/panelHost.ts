import * as vscode from 'vscode';
import type { Logger } from '../../core/logger';
import { PanelWebview } from './views/PanelWebview';
import { MessageSchema, parseMessage } from '../../types/messageSchema';

/**
 * The lifecycle every editor tab of ours shares (the forms, wizards and windows in src/webview/providers/*Panel.ts): the tab is made
 * here, runs a webview bundle in the form shell, answers its page's requests, and disposes what it listened to when it closes. Before,
 * each panel had its own copy (architecture finding 16); a lifecycle fix is now made once.
 */
export interface PanelOptions {
    /** The tab's view type, `shinobi.<name>` */
    viewType: string;
    title: string;
    extensionUri: vscode.Uri;
    /** The bundle the form shell runs, out/webview/<bundle>/bundle.js */
    bundle?: string;
    /** The page shows VS Code's icons */
    codicons?: boolean;
    /** Another page than the form shell (the .NET Tools tab runs the NuGet manager's) */
    html?: (webview: vscode.Webview) => string;
    /** Default: the active editor group */
    column?: vscode.ViewColumn;
    /** Default: true (the page keeps its state while another tab is in front) */
    retainContextWhenHidden?: boolean;
    /** Where failed requests are logged */
    log: Logger;
}

/** What happens to a request that failed: `reply` logs it and shows the error on the page (`{ type: 'error', message }`), `log` only logs it */
export type RequestFailure<Request> = 'reply' | 'log' | ((request: Request, error: unknown) => void);

/** The page's error message 'reply' posts; a tab whose page has none must say what happens to a failure ('log' or its own) */
export type ErrorReply = { type: 'error'; message: string };
type FailureArgument<Request, Message> = ErrorReply extends Message ? [failure?: RequestFailure<Request>] : [failure: Exclude<RequestFailure<Request>, 'reply'>];

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export class PanelHost<Message = unknown> {
    readonly panel: vscode.WebviewPanel;
    /** The webview itself: `panel.webview` throws once the tab is closed, `postMessage` on it answers false */
    readonly webview: vscode.Webview;
    private readonly log: Logger;
    private readonly disposables: vscode.Disposable[] = [];
    private readonly closeCallbacks: (() => void)[] = [];
    private disposed = false;

    constructor(options: PanelOptions) {
        this.log = options.log;
        this.panel = vscode.window.createWebviewPanel(options.viewType, options.title, options.column ?? vscode.ViewColumn.Active, {
            enableScripts: true,
            retainContextWhenHidden: options.retainContextWhenHidden ?? true,
            localResourceRoots: [vscode.Uri.joinPath(options.extensionUri, 'out', 'webview')],
        });
        this.webview = this.panel.webview;
        this.webview.html = options.html
            ? options.html(this.webview)
            : PanelWebview.getHtmlForWebview(options.extensionUri, this.webview, options.title, options.bundle ?? 'template-wizard', options.codicons ?? false);
        this.panel.onDidDispose(() => this.closed());
    }

    get isDisposed(): boolean {
        return this.disposed;
    }

    /** Disposed when the tab closes (at once when it is closed already) */
    register<T extends vscode.Disposable>(...disposables: [T, ...vscode.Disposable[]]): T {
        if (this.disposed) {
            disposables.forEach(disposable => this.disposeQuietly(disposable));
        } else {
            this.disposables.push(...disposables);
        }
        return disposables[0];
    }

    /** Called once when the tab closes (at once when it is closed already) */
    onDidDispose(callback: () => void): void {
        if (this.disposed) {
            callback();
        } else {
            this.closeCallbacks.push(callback);
        }
    }

    /**
     * The page's requests; the listener returns the handling (a test's fake page can wait for it). `schema` is the contract's
     * (types/<feature>.ts): a request it does not allow (an unknown type, a field of the wrong kind) is logged and dropped.
     */
    onRequest<Request extends { type: string }>(schema: MessageSchema<Request>, handle: (request: Request) => Promise<unknown> | unknown, ...[failure = 'reply']: FailureArgument<Request, Message>): void {
        const failed = (request: Request, error: unknown) => {
            if (typeof failure === 'function') {
                failure(request, error);
                return;
            }
            this.log.error(`${request.type} failed:`, error);
            if (failure === 'reply') {
                void this.post({ type: 'error', message: errorText(error) } as Message);
            }
        };
        this.register(this.webview.onDidReceiveMessage((value: unknown) => {
            const parsed = parseMessage(value, schema);
            if (parsed.problem !== undefined) {
                this.log.warn(parsed.problem);
                return Promise.resolve();
            }
            const request = parsed.message;
            try {
                return Promise.resolve(handle(request)).then(() => undefined, error => failed(request, error));
            } catch (error) {
                failed(request, error);
                return Promise.resolve();
            }
        }));
    }

    post(message: Message): Thenable<boolean> {
        return this.webview.postMessage(message);
    }

    reveal(column?: vscode.ViewColumn, preserveFocus?: boolean): void {
        this.panel.reveal(column, preserveFocus);
    }

    /** Closes the tab */
    dispose(): void {
        this.panel.dispose();
    }

    private closed(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.closeCallbacks.splice(0).forEach(callback => callback());
        this.disposables.splice(0).forEach(disposable => this.disposeQuietly(disposable));
    }

    private disposeQuietly(disposable: vscode.Disposable): void {
        try {
            disposable.dispose();
        } catch (error) {
            this.log.error('Disposing a listener of the tab failed:', error);
        }
    }
}

const hostOf = (entry: PanelHost<any> | { readonly host: PanelHost<any> }): PanelHost<any> => entry instanceof PanelHost ? entry : entry.host;

/** The open tabs of a kind, one per key (a project, a folder; the empty key for a tab of which there is one) */
export class OpenPanels<T extends PanelHost<any> | { readonly host: PanelHost<any> }> {
    private readonly open = new Map<string, T>();

    /** `keyOf`: the key the map compares (file paths without case on Windows) */
    constructor(private readonly keyOf: (key: string) => string = key => key) { }

    get size(): number {
        return this.open.size;
    }

    get(key = ''): T | undefined {
        return this.open.get(this.keyOf(key));
    }

    /** The open tab of the key, brought to the front; undefined when there is none */
    reveal(key = '', column?: vscode.ViewColumn, preserveFocus?: boolean): T | undefined {
        const entry = this.get(key);
        if (entry) {
            hostOf(entry).reveal(column, preserveFocus);
        }
        return entry;
    }

    /** Keeps the tab under its key until it closes */
    add(key: string | undefined, entry: T): T {
        const host = hostOf(entry);
        if (host.isDisposed) {
            return entry;
        }
        const mapKey = this.keyOf(key ?? '');
        this.open.set(mapKey, entry);
        host.onDidDispose(() => {
            if (this.open.get(mapKey) === entry) {
                this.open.delete(mapKey);
            }
        });
        return entry;
    }
}

/** The open solution as the tabs see it (SolutionService) */
export interface ActiveSolutionSource<S> {
    getActiveSolution(): S | null | undefined;
    onDidChangeActiveSolution(listener: () => void): vscode.Disposable;
}

/**
 * Follows the open solution: `watch` listens to the one open now, and to the next one instead after Open Solution (what it returned for
 * the one before is disposed); `changed` runs after each switch. Everything ends with the tab.
 */
export function followActiveSolution<S>(host: PanelHost<any>, source: ActiveSolutionSource<S>, watch: (solution: S) => vscode.Disposable[], changed?: () => void): void {
    let watching: vscode.Disposable[] = [];
    const rewatch = () => {
        watching.forEach(disposable => disposable.dispose());
        const solution = source.getActiveSolution();
        watching = solution ? watch(solution) : [];
    };
    rewatch();
    host.register(
        source.onDidChangeActiveSolution(() => {
            rewatch();
            changed?.();
        }),
        { dispose: () => watching.forEach(disposable => disposable.dispose()) },
    );
}
