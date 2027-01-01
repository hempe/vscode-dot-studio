import * as vscode from 'vscode';
import * as path from 'path';
import { csharpBackendDescription, csharpBackendKind, roslynHostApi, serverRequestSender } from '../shared/csharpBackend';
import { isSolutionFilter } from '../solution/solutionFilter';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';

const log = logger('CSharpServer');

/**
 * Our .NET assemblies for the C# backend's language server: the same refactorings built for servers with Roslyn 5.13 or later
 * (a new handler API) and for older ones, both with the assembly name Shinobi.Refactorings. Each is activated with
 * `server/_vs_activateExtension` in this order until one lists handlers; the other is not activated (its types do not load in that
 * server, which it logs as an error with a ReflectionTypeLoadException).
 *
 * package.json's csharpExtensionLoadPaths (the server's `--extension` at its start) names only the first: the server takes one
 * assembly of a name there and refused the second with "... conflicts with extension loaded from .../roslyn-5.13" (Roslyn's
 * ExtensionAssemblyManager). That was harmless, the second was activated all the same from its own folder, but it read like an error.
 * The server finds a handler by its message name among all activated assemblies; the `assemblyFilePath` sent with a request is not read.
 * The host (vscode-roslyn-host) reads the same manifest entry, and takes the first through its API too (loadIntoHost).
 */
export const SERVER_EXTENSION_PATHS = ['out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll', 'out/server-extension/Shinobi.Refactorings.dll'];

const ACTIVATE = 'server/_vs_activateExtension';
const DEACTIVATE = 'server/_vs_deactivateExtension';
const DISPATCH_DOCUMENT = 'textDocument/_vs_dispatchExtensionMessage';
// Servers up to Roslyn 5.12 (C# extension 2.160) spell it "dipatch"; 5.13 fixed the name
const DISPATCH_DOCUMENT_OLD = 'textDocument/_vs_dipatchExtensionMessage';
const NO_METHOD = /No method by the name/i;
const NO_HANDLER = /No handler found/i;

const ALREADY_REGISTERED = /already registered/i;
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
/**
 * The server could not find our handler: "No handler found for message <name>." in English; in another language (Roslyn translates its
 * messages: "找不到消息 <name> 的处理程序。" in a Chinese VS Code) the text differs, but it names the handler, which no other error of a
 * dispatch does (a handler that throws answers with extensionException instead)
 */
const isNoHandler = (error: unknown, handler: string): boolean => NO_HANDLER.test(messageOf(error)) || messageOf(error).includes(handler);

/**
 * Has the C# language server open a solution or solution filter now. The C# extensions send `solution/open` as a notification and
 * read `dotnet.defaultSolution` only at their first start (a restart reopens what it had), and their API only sends requests: the server
 * dispatches by method name, so the request reaches the same handler. The host opens a solution or solution filter through its API
 * (restarting its server when it had loaded another: no projects are kept, #64); `projects`: the filter's, for a host that takes no
 * filter. False when there is no server or it refused.
 */
export async function openInLanguageServer(solutionPath: string, projects?: readonly string[]): Promise<boolean> {
    if (csharpBackendKind() === 'host') {
        return openInHost(solutionPath, projects);
    }
    const send = await serverRequestSender();
    if (!send) {
        return false;
    }
    try {
        const sent = send<unknown>('solution/open', { solution: vscode.Uri.file(solutionPath).toString() });
        // A handler without an answer must not hold the caller forever: no answer within a while counts as taken
        await Promise.race([sent, new Promise(resolve => setTimeout(resolve, 15000))]);
        return true;
    } catch (error) {
        log.warn(`The C# language server did not open ${solutionPath}:`, error);
        return false;
    }
}

/**
 * openInLanguageServer for the host: its openSolution, a solution filter too (host 5f7ecb1). A host before that refuses a filter: then
 * the filter's projects (`projects`) through openProjects
 */
async function openInHost(solutionPath: string, projects: readonly string[] | undefined): Promise<boolean> {
    try {
        const api = await roslynHostApi();
        if (!api) {
            return false;
        }
        try {
            await api.openSolution(solutionPath);
        } catch (error) {
            if (!isSolutionFilter(solutionPath) || !projects?.length) {
                throw error;
            }
            log.debug(`The host did not open the filter ${solutionPath} (${messageOf(error)}): its projects instead`);
            await api.openProjects(projects);
        }
        return true;
    } catch (error) {
        log.warn(`The C# language server of the host did not open ${solutionPath}:`, error);
        return false;
    }
}

/**
 * The host (vscode-roslyn-host) loads our assembly into its server with `--extension` (its API addServerExtensions, or our manifest's
 * csharpExtensionLoadPaths, which it reads too): Roslyn loads the refactoring providers of an assembly only at its start. Nothing when
 * its server lists the assembly already, or when the host has no such API (then `server/_vs_activateExtension` loads the handlers alone).
 */
export async function loadIntoHost(assembly: string): Promise<vscode.Disposable | undefined> {
    const api = await roslynHostApi();
    if (!api?.addServerExtensions) {
        return undefined;
    }
    const same = (file: string) => path.normalize(file).toLowerCase() === path.normalize(assembly).toLowerCase();
    if (api.status.serverExtensions?.some(same)) {
        return undefined;
    }
    log.info(`Loading ${assembly} into the host's language server`);
    return api.addServerExtensions([assembly]);
}

/** The server runs but cannot use our assemblies (a C# extension whose server changed the extension API): the refactorings are off */
export class ServerExtensionIncompatibleError extends Error {}

/** A handler refused the refactoring (the class has the member already, the file changed...): the server's reason, nothing was changed */
export class RefactoringRefusedError extends Error {}

/**
 * Error codes of the language server protocol that say the server is not ready or dropped the request (it starts, a document
 * changed): an activation that fails with one of them is tried again later, not a server that cannot load our assemblies
 */
const TRANSIENT_CODES = new Set([-32002, -32800, -32801, -32802]);

/** The server answered the activation with an error of its own (a response error has a code; "Client is not running" has none) */
const isServerAnswer = (error: unknown): boolean => {
    const code = (error as { code?: unknown } | undefined)?.code;
    return typeof code === 'number' && !TRANSIENT_CODES.has(code);
};

/** What our handlers answer (Shinobi.Refactorings HandlerReply): the result, or why there is none */
interface HandlerReply<R> { value?: R; refusal?: string; error?: string }

/** What the server answers an activation: the handlers it found in the assembly (none when its types do not load in this server) */
interface ActivateReply { documentMessageHandlers?: string[]; workspaceMessageHandlers?: string[] }

/** What the server answers a dispatch: the handler's answer as JSON ("" when the handler threw), and on newer servers the exception */
interface DispatchReply { response?: string; extensionException?: { message?: string; Message?: string } }

/** Messages to the handlers of our assembly in the Roslyn language server of the C# extension */
export class CSharpServer {
    private activated: Promise<unknown> | undefined;
    /** The forced registration running now (see activate) */
    private forcing?: Promise<unknown>;
    private dispatchMethod = DISPATCH_DOCUMENT;
    /** The assembly whose handlers the server knows (the one for its Roslyn) */
    private assembly = 0;
    /**
     * The last registration found our handlers in one of the assemblies (its activation listed them, or it was registered already). Then a
     * "No handler found" is about the document, not about the server: it looks the handlers up in the document's workspace, and a file whose
     * project it has not loaded yet (the first seconds of a window, a reload) is in its miscellaneous files, where nothing is registered (#71)
     */
    private handlersTaken = false;
    /** Set once the server turned out not to take our assemblies: no more questions to it, the user was told once */
    private incompatible: ServerExtensionIncompatibleError | undefined;
    /** The user was told that the refactorings cannot run in this server */
    private warned = false;
    /** The host was asked to load our assembly into its server (loadIntoHost) */
    private hostLoaded = false;

    constructor(private readonly assemblyPaths: readonly string[]) {}

    /** True when a C# backend with the server API is installed (a C# extension with its experimental API, or the host) */
    static async isAvailable(): Promise<boolean> {
        return !!(await serverRequestSender());
    }

    private async send<R>(method: string, params: unknown): Promise<R> {
        const send = await serverRequestSender();
        if (!send) {
            throw new Error(t('The C# extension is not available (or too old to send requests to its language server).'));
        }
        log.debug(`${method} ${JSON.stringify(params)}`);
        return send<R>(method, params);
    }

    /**
     * Has the server load our assembly for its Roslyn (see register). The server refuses a second registration ("is already registered"), which it is
     * when this window forgot it did it (the C# extension kept its server, the registration is gone with a project or solution
     * reload, or two requests raced): that is fine, unless `force` (the handler is not found although it is registered), then
     * the registration is dropped and made again.
     */
    private activate(force = false): Promise<unknown> {
        // A forced registration that is running is shared: two requests that both found the handler gone (Ctrl+. asks several at once
        // after a project reload) each dropped and made the registration, the second's activation then met the first's and failed
        // with "already registered", and the refactorings gave up for the window
        if (force && this.forcing) {
            return this.forcing;
        }
        if (!this.activated || force) {
            const activation = this.register(force).catch(error => {
                if (this.activated === activation) {
                    this.activated = undefined;
                }
                throw error;
            });
            this.activated = activation;
            if (force) {
                this.forcing = activation;
                void activation.finally(() => {
                    if (this.forcing === activation) {
                        this.forcing = undefined;
                    }
                }).catch(() => undefined);
            }
        }
        return this.activated;
    }

    /** Activates the assemblies in order and stops at the first whose activation lists handlers (the build for this server's Roslyn) */
    private async register(force: boolean): Promise<void> {
        if (!this.hostLoaded && this.assemblyPaths.length > 0 && csharpBackendKind() === 'host') {
            // Once per window: the host keeps the assembly in its list across restarts of its server
            this.hostLoaded = true;
            try {
                await loadIntoHost(this.assemblyPaths[0]);
            } catch (error) {
                log.warn(`The host did not load ${this.assemblyPaths[0]}:`, error);
            }
        }
        const errors: unknown[] = [];
        for (const [index, assemblyFilePath] of this.assemblyPaths.entries()) {
            try {
                const reply = await this.registerOne(assemblyFilePath, force);
                // Registered already (by this window before, or a request at the same time): that assembly is the one, the next
                // (the build for older Roslyn) would only fail to load on this server
                if (reply === 'registered' || reply?.documentMessageHandlers?.length || reply?.workspaceMessageHandlers?.length) {
                    log.debug(`The server took the handlers of ${assemblyFilePath}`);
                    this.assembly = index;
                    this.handlersTaken = true;
                    return;
                }
            } catch (error) {
                log.debug(`${assemblyFilePath} not activated: ${messageOf(error)}`);
                errors.push(error);
            }
        }
        // No assembly's activation listed handlers: their types do not load in this server
        this.handlersTaken = false;
        if (errors.length === this.assemblyPaths.length) {
            throw errors[0];
        }
    }

    /** The server's answer to the activation; 'registered' when it was registered already (no list of handlers then) */
    private async registerOne(assemblyFilePath: string, force: boolean): Promise<ActivateReply | 'registered'> {
        const request = { assemblyFilePath };
        try {
            return await this.send<ActivateReply>(ACTIVATE, request);
        } catch (error) {
            if (!ALREADY_REGISTERED.test(messageOf(error))) {
                // In another language the server's text differs ("扩展 '<path>' 已被注册。" in a Chinese VS Code) but names the
                // assembly: it is registered again. When it was not registered (an error that names the file for another reason) the
                // deactivation fails and the first error stands
                if (!messageOf(error).includes(assemblyFilePath)) {
                    throw error;
                }
                try {
                    await this.send(DEACTIVATE, request);
                } catch {
                    throw error;
                }
                return this.send<ActivateReply>(ACTIVATE, request);
            }
            if (force) {
                await this.send(DEACTIVATE, request);
                return this.send<ActivateReply>(ACTIVATE, request);
            }
            return 'registered';
        }
    }

    /**
     * A document message to our handlers, under the name this server knows: the one that worked last, then the other. Each request
     * tries both itself and only the name that answered is remembered: requests at the same time (Ctrl+. asks for several) used to
     * switch the name back and forth, and the second then gave up on a server that knows the old name (#18).
     */
    private async dispatch<R>(params: unknown): Promise<R> {
        const first = this.dispatchMethod;
        let lastError: unknown;
        for (const method of [first, first === DISPATCH_DOCUMENT ? DISPATCH_DOCUMENT_OLD : DISPATCH_DOCUMENT]) {
            try {
                const reply = await this.send<R>(method, params);
                if (method !== this.dispatchMethod) {
                    log.debug(`The server answers ${method}`);
                    this.dispatchMethod = method;
                }
                return reply;
            } catch (error) {
                if (!NO_METHOD.test(messageOf(error))) {
                    throw error;
                }
                lastError = error;
            }
        }
        throw this.markIncompatible(messageOf(lastError));
    }

    /** A request of the language server's own protocol (`textDocument/codeAction`, `codeAction/resolve`...) */
    request<R>(method: string, params: unknown): Promise<R> {
        return this.send<R>(method, params);
    }

    /**
     * Names the assembly whose handlers the server took (from the activation), then the others. The server itself looks the handler up by
     * its name and does not read the path; a "No handler found" for every one of them is what this tells apart from other errors
     */
    private async dispatchToAssembly<R>(handler: string, params: { textDocument: { uri: string }; message: string }): Promise<R> {
        let lastError: unknown;
        for (let i = 0; i < this.assemblyPaths.length; i++) {
            const index = (this.assembly + i) % this.assemblyPaths.length;
            try {
                const reply = await this.dispatch<R>({ ...params, messageName: handler, assemblyFilePath: this.assemblyPaths[index] });
                if (index !== this.assembly) {
                    log.debug(`The server knows the handlers of ${this.assemblyPaths[index]}`);
                    this.assembly = index;
                }
                return reply;
            } catch (error) {
                if (!isNoHandler(error, handler)) {
                    throw error;
                }
                lastError = error;
            }
        }
        throw lastError;
    }

    /** Remembers that the server cannot take our assemblies and tells the user once; returns the error to throw */
    private markIncompatible(detail: string): ServerExtensionIncompatibleError {
        if (!this.incompatible) {
            this.incompatible = new ServerExtensionIncompatibleError(detail);
            this.warn(detail);
        }
        return this.incompatible;
    }

    /** Tells the user once that the refactorings cannot run in this server, with Report Issue */
    private warn(detail: string): void {
        if (!this.warned) {
            this.warned = true;
            const installed = csharpBackendDescription();
            const version = installed ?? 'the C# extension'; // for the log and the issue, which stay English
            log.warn(`The language server of ${version} cannot use the refactorings: ${detail}`);
            const report = t('Report Issue');
            void vscode.window.showWarningMessage(
                installed
                    ? t('The refactorings of Shinobi .NET Studio cannot run in the language server of {0}, so Ctrl+. shows only the server\'s own. Everything else works; an update of Shinobi .NET Studio will support this version.', installed)
                    : t('The refactorings of Shinobi .NET Studio cannot run in the language server of the C# extension, so Ctrl+. shows only the server\'s own. Everything else works; an update of Shinobi .NET Studio will support this version.'),
                report,
            ).then(answer => {
                if (answer === report) {
                    const title = `Refactorings do not load with ${version}`;
                    const body = `The language server of ${version} cannot use the refactorings:\n\n\`\`\`\n${detail}\n\`\`\``;
                    // Report Issue... adds the versions and the log, and shows the text before anything is sent
                    void vscode.commands.executeCommand('shinobi.reportIssue', { title, description: body });
                }
            });
        }
    }

    /** Runs the handler `handler` (a class of our assembly) on `document` and returns its JSON answer */
    async document<M, R>(document: vscode.Uri, handler: string, message: M): Promise<R | undefined> {
        if (this.incompatible) {
            throw this.incompatible;
        }
        const dispatch = async () => this.dispatchToAssembly<DispatchReply>(handler, {
            textDocument: { uri: document.toString() },
            message: JSON.stringify(message),
        });
        try {
            await this.activate();
        } catch (error) {
            // The server could not load either assembly (one is missing or broken): the user is told once, with the server's reason.
            // Not remembered as incompatible: the next request tries again (a repaired installation, a server that restarted)
            if (isServerAnswer(error)) {
                this.warn(messageOf(error));
            }
            throw error;
        }
        let reply: DispatchReply;
        try {
            reply = await dispatch();
        } catch (error) {
            if (!isNoHandler(error, handler)) {
                throw error;
            }
            // The server restarted since: it has to be told about our assembly again
            log.debug(`${handler} not known to the server, activating the extension again`);
            await this.activate(true);
            try {
                reply = await dispatch();
            } catch (second) {
                if (!isNoHandler(second, handler)) {
                    throw second;
                }
                // The server took our handlers and still does not find them for this document: it is not in a loaded project yet (it
                // is in the server's miscellaneous files while the solution loads), no action for it now; the next request asks again
                if (this.handlersTaken) {
                    log.debug(`${handler}: the server has not put ${document.toString()} into a loaded project yet`);
                    throw second;
                }
                // Registered again, no handlers listed, and still unknown: the server does not take our assemblies
                throw this.markIncompatible(messageOf(second));
            }
        }
        return CSharpServer.unwrap<R>(handler, reply);
    }

    /** The result of the handler's answer; its refusal or error thrown with the message */
    private static unwrap<R>(handler: string, reply: DispatchReply): R | undefined {
        if (!reply.response) {
            // The handler threw past its own catch (an older assembly, a message that did not deserialize): the server's exception, if it sent one
            const thrown = reply.extensionException?.message ?? reply.extensionException?.Message;
            if (thrown) {
                throw new Error(thrown);
            }
            return undefined;
        }
        const answer = JSON.parse(reply.response) as HandlerReply<R> | null;
        if (answer?.refusal) {
            throw new RefactoringRefusedError(answer.refusal);
        }
        if (answer?.error) {
            log.error(`${handler} failed: ${answer.error}`);
            throw new Error(answer.error);
        }
        return answer?.value;
    }
}
