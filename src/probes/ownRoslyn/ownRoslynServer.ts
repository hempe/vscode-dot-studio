/*
 * PROBE (branch probe/own-roslyn-ls, 2026-12-19): runs Roslyn's language server (Microsoft.CodeAnalysis.LanguageServer, MIT, from the
 * nuget.org package roslyn-language-server.<rid>) ourselves with vscode-languageclient, without any C# extension. Off by default: it only
 * starts with the command shinobi.probe.startOwnRoslyn (not contributed to the palette) or when the environment variable
 * SHINOBI_PROBE_ROSLYN_DIR names the server folder at activation. Not product code; see
 * docs/superpowers/plans/2026-12-19-own-roslyn-ls.md for what it showed.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import {
    LanguageClient, LanguageClientOptions, ServerOptions, TransportKind, RequestType, State,
    ConfigurationParams, CancellationToken, RequestHandler, ResponseError,
} from 'vscode-languageclient/node';
import { logger } from '../../core/logger';
import { runBattery } from './battery';

const log = logger('OwnRoslynProbe');

/** What `textDocument/_vs_getProjectContexts` answers: the projects (and target frameworks) a file is in, and the one in use */
interface VSProjectContext { _vs_id: string; _vs_label: string; _vs_kind: number; _vs_is_miscellaneous?: boolean }
interface VSProjectContextList { _vs_projectContexts: VSProjectContext[]; _vs_defaultIndex: number; _vs_key: string }

const GetProjectContexts = new RequestType<{ _vs_textDocument: { uri: string } }, VSProjectContextList, void>('textDocument/_vs_getProjectContexts');

/** Times of the probe run, written to the log folder for the report */
const times: Record<string, number> = {};
const t0 = Date.now();
const mark = (name: string) => {
    if (times[name] === undefined) {
        times[name] = Date.now() - t0;
        log.info(`[probe] ${name} after ${times[name]} ms`);
    }
};

let client: LanguageClient | undefined;
let logDirectory: string | undefined;
let pid: number | undefined;

/** The probe's client, for our refactorings (csharpServer.ts) when no C# extension is installed */
export function ownRoslynClient(): LanguageClient | undefined {
    return client?.state === State.Running ? client : undefined;
}

/**
 * The server asks `workspace/configuration` with Roslyn's names (`csharp|inlay_hints.dotnet_enable_inlay_hints_for_parameters`); the C#
 * extension maps them to its settings (`dotnet.inlayHints.enableInlayHintsForParameters`). Same mapping as the C# extension's (read from
 * its dist/extension.js, function rSe), so a user's existing dotnet.* / csharp.* settings would keep working.
 */
export function toVsCodeSetting(section: string): string | undefined {
    const bar = section.indexOf('|');
    if (bar !== -1 && section.substring(0, bar) !== 'csharp') {
        return undefined;
    }
    const dot = section.lastIndexOf('.');
    if (dot === -1) {
        return undefined;
    }
    const name = section.substring(dot + 1);
    const group = section.substring(bar === -1 ? 0 : bar + 1, dot);
    const prefix = ['dotnet', 'csharp'].find(p => name.startsWith(p)) ?? '';
    const rest = prefix === '' ? name : name.substring(prefix.length + 1);
    const camel = (s: string) => {
        const parts = s.split('_').map(p => p.toLowerCase());
        return parts.length <= 1 ? s.toLowerCase() : parts[0] + parts.slice(1).map(p => p.charAt(0).toUpperCase() + p.substring(1)).join('');
    };
    return prefix === '' ? `${camel(group)}.${camel(rest)}` : `${camel(prefix)}.${camel(group)}.${camel(rest)}`;
}

/** Defaults the probe sends where the C# extension's settings are not installed (they are its contributions, not ours) */
const PROBE_DEFAULTS: Record<string, unknown> = {
    'dotnet.inlayHints.enableInlayHintsForParameters': true,
    'csharp.inlayHints.enableInlayHintsForTypes': true,
    'dotnet.backgroundAnalysis.analyzerDiagnosticsScope': 'openFiles',
    'dotnet.backgroundAnalysis.compilerDiagnosticsScope': 'openFiles',
};

/** The active project context per file, chosen with the probe's picker; stamped on every request as `_vs_projectContext` */
const chosenContext = new Map<string, VSProjectContext>();

async function pickContext(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!client || !editor) {
        return;
    }
    const uri = editor.document.uri.toString();
    const list = await client.sendRequest(GetProjectContexts, { _vs_textDocument: { uri } });
    const items = list._vs_projectContexts.map(c => ({ label: c._vs_label, description: c._vs_id, context: c }));
    const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Project context (probe)' });
    if (picked) {
        chosenContext.set(uri, picked.context);
        status.text = `$(symbol-namespace) ${picked.context._vs_label}`;
        // The C# extension asks the server to re-query its feature providers after a switch (diagnostics, semantic tokens)
        await client.sendRequest('workspace/featureProviders/_vs_refresh').catch(() => undefined);
    }
}

let status: vscode.StatusBarItem;

async function refreshStatus(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!client || !editor || !['csharp', 'aspnetcorerazor'].includes(editor.document.languageId)) {
        status.hide();
        return;
    }
    const uri = editor.document.uri.toString();
    try {
        const list = await client.sendRequest(GetProjectContexts, { _vs_textDocument: { uri } });
        const current = chosenContext.get(uri) ?? list._vs_projectContexts[list._vs_defaultIndex];
        status.text = `$(symbol-namespace) ${current?._vs_label ?? '?'}${list._vs_projectContexts.length > 1 ? ` (${list._vs_projectContexts.length})` : ''}`;
        status.tooltip = list._vs_projectContexts.map(c => c._vs_label).join('\n');
        status.show();
    } catch (error) {
        log.debug('[probe] project contexts:', error);
    }
}

/** Adds the chosen context to a request's text document, as the C# extension's middleware does (tryAddProjectContext) */
function stampContext(params: unknown): void {
    const p = params as { textDocument?: { uri?: string; _vs_projectContext?: unknown }; _vs_textDocument?: { uri?: string; _vs_projectContext?: unknown } } | undefined;
    const doc = p?.textDocument ?? p?._vs_textDocument;
    if (doc?.uri) {
        const context = chosenContext.get(doc.uri);
        if (context) {
            doc._vs_projectContext = context;
        }
    }
}

export async function startOwnRoslyn(context: vscode.ExtensionContext, serverDirectory: string, solution?: string): Promise<LanguageClient> {
    if (client) {
        return client;
    }
    const executable = path.join(serverDirectory, process.platform === 'win32' ? 'Microsoft.CodeAnalysis.LanguageServer.exe' : 'Microsoft.CodeAnalysis.LanguageServer');
    logDirectory = path.join(context.logUri.fsPath, 'own-roslyn');
    fs.mkdirSync(logDirectory, { recursive: true });
    // Our refactorings, the same way package.json's csharpExtensionLoadPaths hands them to the C# extension's server
    const ours = path.join(context.extensionPath, 'out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll');
    const args = [
        '--logLevel', process.env.SHINOBI_PROBE_ROSLYN_LOGLEVEL ?? 'Information',
        '--telemetryLevel', 'off',
        '--extensionLogDirectory', logDirectory,
        '--csharpDesignTimePath', path.join(serverDirectory, 'Targets', 'Microsoft.CSharpExtension.DesignTime.targets'),
        `--clientProcessId=${process.pid}`,
        ...(fs.existsSync(ours) ? ['--extension', ours] : []),
    ];
    log.info(`[probe] starting ${executable} ${args.join(' ')}`);
    const serverOptions: ServerOptions = {
        command: executable, args, transport: TransportKind.stdio,
        // The server needs a .NET 10 runtime; DOTNET_ROOT lets an apphost find a runtime outside the default places
        options: { env: { ...process.env, DOTNET_gcServer: '0' } },
    };
    const clientOptions: LanguageClientOptions = {
        // Only C#: the server registers its Razor features for aspnetcorerazor itself (26 dynamic registrations); naming Razor here too
        // made every Razor answer come twice (hover, code lens, ten copies of each diagnostic)
        documentSelector: [{ language: 'csharp' }],
        outputChannelName: 'Shinobi: own C# language server (probe)',
        progressOnInitialization: true,
        middleware: {
            workspace: {
                configuration: (params: ConfigurationParams, _token: CancellationToken, _next: RequestHandler<ConfigurationParams, unknown[], void>) => {
                    const all = vscode.workspace.getConfiguration();
                    return params.items.map(item => {
                        const key = item.section ? toVsCodeSetting(item.section) : undefined;
                        if (!key) {
                            return null;
                        }
                        return all.get(key) ?? PROBE_DEFAULTS[key] ?? null;
                    });
                },
            },
            sendRequest: (type, params, token, next) => {
                stampContext(params);
                return next(type, params, token);
            },
        },
    };
    client = new LanguageClient('shinobi.ownRoslyn', 'Shinobi: own C# language server (probe)', serverOptions, clientOptions);
    // Notifications and requests of Roslyn's own protocol that the C# extension handles; the probe logs them
    client.onNotification('workspace/projectInitializationComplete', () => {
        mark('projectInitializationComplete');
        writeTimes();
        void refreshStatus();
    });
    client.onNotification('window/_roslyn_showToast', (p: { message?: string }) => {
        log.info(`[probe] toast: ${p?.message}`);
        void vscode.window.showInformationMessage(`Roslyn: ${p?.message}`);
    });
    client.onRequest('workspace/_roslyn_projectNeedsRestore', (p: unknown) => {
        log.info(`[probe] projectNeedsRestore ${JSON.stringify(p)}`);
        return null;
    });
    client.onRequest('razor/updateHtml', (p: { textDocument?: { uri?: string }; text?: string }) => {
        // Cohosted Razor hands the HTML part of a .razor file to the client, which answers HTML requests with VS Code's HTML features
        log.info(`[probe] razor/updateHtml ${p?.textDocument?.uri} (${p?.text?.length ?? 0} chars)`);
        return null;
    });
    // The HTML part of Razor: the server asks the client (the C# extension answers from a virtual .html document through VS Code's HTML
    // features, src/razor/src/html in vscode-csharp). The probe answers "nothing" so no error toast comes; rebuilding it is a part of its own
    for (const method of ['textDocument/foldingRange', 'textDocument/documentColor', 'textDocument/colorPresentation', 'textDocument/completion',
        'textDocument/hover', 'textDocument/documentHighlight', 'textDocument/definition', 'textDocument/references', 'textDocument/signatureHelp',
        'textDocument/formatting', 'textDocument/rangeFormatting', 'textDocument/onTypeFormatting', 'textDocument/linkedEditingRange', 'textDocument/documentLink']) {
        client.onRequest(method, () => {
            log.debug(`[probe] Razor asked for HTML ${method}: not answered by the probe`);
            return null;
        });
    }
    mark('clientCreated');
    await client.start();
    mark('initialized');
    pid = (client as any)._serverProcess?.pid as number | undefined;
    times.pid = pid ?? -1;
    if (solution) {
        await client.sendNotification('solution/open', { solution: vscode.Uri.file(solution).toString() });
        mark('solutionOpenSent');
    }
    status = vscode.window.createStatusBarItem('shinobi.ownRoslyn.context', vscode.StatusBarAlignment.Right, 100);
    status.command = 'shinobi.probe.ownRoslynContext';
    context.subscriptions.push(status, vscode.window.onDidChangeActiveTextEditor(() => void refreshStatus()),
        vscode.commands.registerCommand('shinobi.probe.ownRoslynContext', pickContext));
    void refreshStatus();
    return client;
}

function writeTimes(): void {
    if (logDirectory) {
        try {
            fs.writeFileSync(path.join(logDirectory, 'probe-times.json'), JSON.stringify(times, null, 1));
        } catch (error) {
            log.warn('[probe] times not written', error);
        }
    }
}

/** For the measurement: the server's resident memory now (Linux only), in MB */
function rssMb(processId: number | undefined): number | undefined {
    try {
        const statusText = fs.readFileSync(`/proc/${processId}/status`, 'utf8');
        const kb = /VmRSS:\s+(\d+)/.exec(statusText)?.[1];
        return kb ? Math.round(Number(kb) / 1024) : undefined;
    } catch {
        return undefined;
    }
}

export function registerOwnRoslynProbe(context: vscode.ExtensionContext): void {
    const start = async (dir?: string) => {
        const serverDirectory = dir ?? process.env.SHINOBI_PROBE_ROSLYN_DIR;
        if (!serverDirectory) {
            void vscode.window.showErrorMessage('Set SHINOBI_PROBE_ROSLYN_DIR to the folder of Microsoft.CodeAnalysis.LanguageServer');
            return;
        }
        const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const solution = process.env.SHINOBI_PROBE_ROSLYN_SOLUTION
            ?? (folder ? fs.readdirSync(folder).filter(f => /\.slnx?$/.test(f)).map(f => path.join(folder, f))[0] : undefined);
        try {
            await startOwnRoslyn(context, serverDirectory, solution);
        } catch (error) {
            log.error('[probe] start failed', error instanceof ResponseError ? error.message : error);
            void vscode.window.showErrorMessage(`Own C# language server (probe) did not start: ${error instanceof Error ? error.message : String(error)}`);
        }
    };
    context.subscriptions.push(
        vscode.commands.registerCommand('shinobi.probe.startOwnRoslyn', start),
        vscode.commands.registerCommand('shinobi.probe.ownRoslynStats', () => {
            const stats = { ...times, rssMb: rssMb(pid) };
            writeTimes();
            return stats;
        }),
        { dispose: () => void client?.stop() },
    );
    if (process.env.SHINOBI_PROBE_ROSLYN_DIR) {
        void start();
    }
    const battery = process.env.SHINOBI_PROBE_BATTERY;
    if (battery) {
        void (async () => {
            if (process.env.SHINOBI_PROBE_ROSLYN_DIR) {
                // our own server: start once it says the projects are loaded
                await new Promise<void>(resolve => {
                    const timer = setInterval(() => {
                        if (times.projectInitializationComplete !== undefined) {
                            clearInterval(timer);
                            resolve();
                        }
                    }, 250);
                });
            } else {
                await new Promise(resolve => setTimeout(resolve, 5000));
            }
            const results = await runBattery(battery, process.env.SHINOBI_PROBE_ROSLYN_DIR ? setContextFor : undefined);
            Object.assign(results, { times: { ...times }, rssMbAfter: rssMb(pid) });
            fs.writeFileSync(battery, JSON.stringify(results, null, 1));
            fs.writeFileSync(`${battery}.done`, '');
        })().catch(error => {
            log.error('[probe] battery failed', error);
            fs.writeFileSync(`${battery}.done`, String(error));
        });
    }
}

/** Sets the project context of a file to the first whose label matches (the battery's multi-target step) */
async function setContextFor(uri: vscode.Uri, label: RegExp): Promise<string | undefined> {
    if (!client) {
        return undefined;
    }
    const list = await client.sendRequest(GetProjectContexts, { _vs_textDocument: { uri: uri.toString() } });
    const context = list._vs_projectContexts.find(c => label.test(c._vs_label));
    if (context) {
        chosenContext.set(uri.toString(), context);
        await client.sendRequest('workspace/featureProviders/_vs_refresh').catch(() => undefined);
    }
    return `${list._vs_projectContexts.map(c => c._vs_label).join(' | ')} -> ${context?._vs_label}`;
}
