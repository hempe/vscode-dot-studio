import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { sln } from '../../core/utils';
import { t } from '../../core/i18n';
import { whenDotnet } from './dotnetPresence';

const log = logger('CSharpExtensionCheck');

/**
 * C# extensions that provide the `coreclr` debugger and the C# language server.
 * Either one works; package.json can't express "one of", so this is checked at runtime.
 */
export const CSHARP_EXTENSIONS = {
    /** Microsoft's, only licensed for Microsoft VS Code (no subscription needed) */
    microsoft: 'ms-dotnettools.csharp',
    /** Open source fork with netcoredbg, available on Open VSX (VSCodium, Cursor, ...) */
    openSource: 'muhammad-sammy.csharp',
} as const;

/**
 * JetBrains' ReSharper for VS Code. JetBrains advise turning Microsoft's C# extension off next to it; it brings its own language
 * server and a `coreclr` debugger (after its setup and with a licence), but not the Roslyn server our refactorings, namespace updates,
 * Attach to Process and the Error List's live results use (probed 2026-12-19 with 2026.3.2, docs/troubleshooting.md)
 */
export const RESHARPER_EXTENSION = 'JetBrains.resharper-code';

const DISMISSED_KEY = 'shinobi.csharpExtensionCheck.dismissed';
const RESHARPER_DISMISSED_KEY = 'shinobi.csharpExtensionCheck.resharperDismissed';

/**
 * The C# extension whose language server we talk to: the one that runs. With both installed (Microsoft's and the Open VSX one) only
 * one can run, and activating the other fails ("command 'csharp.changeProjectContext' already exists"), which kept the server from
 * opening a solution filter (check-unload-language-server). Before either runs: Microsoft's, then the Open VSX one.
 */
export function csharpExtensionInUse<T = unknown>(): vscode.Extension<T> | undefined {
    const installed = Object.values(CSHARP_EXTENSIONS).map(id => vscode.extensions.getExtension<T>(id)).filter((e): e is vscode.Extension<T> => !!e);
    return installed.find(extension => extension.isActive) ?? installed[0];
}

/**
 * Starts the C# extension in use (see csharpExtensionInUse) and returns its exports. With both installed the other one may be starting
 * already (VS Code reports an extension as active only once its activation finished): then starting this one fails on the other's
 * commands, and the other's activation is awaited instead (activate() of a starting extension waits for it).
 */
export async function startCSharpExtension<T = unknown>(): Promise<T | undefined> {
    const extension = csharpExtensionInUse<T>();
    if (!extension) {
        return undefined;
    }
    if (extension.isActive) {
        return extension.exports;
    }
    try {
        return await extension.activate();
    } catch (error) {
        const other = Object.values(CSHARP_EXTENSIONS).filter(id => id !== extension.id).map(id => vscode.extensions.getExtension<T>(id)).find(found => !!found);
        if (!other) {
            throw error;
        }
        return other.isActive ? other.exports : await other.activate();
    }
}

export function hasCSharpExtension(): boolean {
    return Object.values(CSHARP_EXTENSIONS).some(id => vscode.extensions.getExtension(id) !== undefined);
}

/** The extension to suggest: Microsoft's in VS Code, the open source one in other editors */
export function recommendedCSharpExtension(): string {
    return vscode.env.uriScheme === 'vscode' || vscode.env.uriScheme === 'vscode-insiders'
        ? CSHARP_EXTENSIONS.microsoft
        : CSHARP_EXTENSIONS.openSource;
}

/** The folders of an extensions folder's `.obsolete` (`{ "<folder>": true }`): extensions uninstalled but not yet removed */
function readObsolete(folder: string): Set<string> {
    try {
        const obsolete: unknown = JSON.parse(fs.readFileSync(path.join(folder, '.obsolete'), 'utf8'));
        return new Set(obsolete && typeof obsolete === 'object' ? Object.keys(obsolete).filter(key => (obsolete as Record<string, unknown>)[key]) : []);
    } catch {
        return new Set();
    }
}

/**
 * The `extensions.json` of the active profile when it is not the default one, or undefined. The API names no profile; a profile other
 * than the default keeps its list of installed extensions in `User/profiles/<id>/extensions.json`, next to its `globalStorage`, which
 * holds this extension's global storage. A profile that uses the default profile's extensions has no list of its own: undefined, so the
 * default's is read
 */
export function profileExtensionsFile(globalStorage: vscode.Uri | undefined): string | undefined {
    if (globalStorage?.scheme !== 'file') {
        return undefined;
    }
    const storageHome = path.dirname(globalStorage.fsPath);
    const profile = path.dirname(storageHome);
    if (path.basename(storageHome) !== 'globalStorage' || path.basename(path.dirname(profile)) !== 'profiles') {
        return undefined;
    }
    const file = path.join(profile, 'extensions.json');
    return fs.existsSync(file) ? file : undefined;
}

/**
 * The C# extension that is installed but turned off (the recommended one first), or undefined. The API lists enabled extensions only;
 * the active profile's `extensions.json` lists every installed one: for the default profile the one in the extensions folder (next to
 * the enabled extensions installed there, this one included), for another profile `profileExtensions` (its entries are folders of the
 * same extensions folder). An entry counts only while its folder is there and not in `.obsolete` (uninstalled, removed at a later
 * start). Undefined where it cannot be read (a development host whose other extensions are built in, a remote window): Install then
 */
export function turnedOffCSharpExtension(profileExtensions?: string): string | undefined {
    const installed = new Set<string>();
    for (const folder of new Set(vscode.extensions.all.map(extension => path.dirname(extension.extensionPath)))) {
        try {
            const entries: unknown = JSON.parse(fs.readFileSync(profileExtensions ?? path.join(folder, 'extensions.json'), 'utf8'));
            const obsolete = readObsolete(folder);
            for (const entry of Array.isArray(entries) ? entries : []) {
                const { identifier, relativeLocation } = entry as { identifier?: { id?: unknown }; relativeLocation?: unknown };
                if (typeof identifier?.id === 'string' && typeof relativeLocation === 'string'
                    && !obsolete.has(relativeLocation) && fs.existsSync(path.join(folder, relativeLocation))) {
                    installed.add(identifier.id.toLowerCase());
                }
            }
        } catch {
            // not an extensions folder (built-in extensions, a development copy)
        }
    }
    const recommended = recommendedCSharpExtension();
    return [recommended, ...Object.values(CSHARP_EXTENSIONS).filter(id => id !== recommended)].find(id => installed.has(id));
}

/**
 * `checkCSharpExtension` once the window is a .NET one (.NET files in the workspace, now or later, or a C# document): not in a
 * frontend folder whose .xml or .http file activated us (#144)
 */
export function checkCSharpExtensionWhenDotnet(context: vscode.ExtensionContext): void {
    context.subscriptions.push(whenDotnet(() => void checkCSharpExtension(context)));
}

/** Warns (once, until dismissed) when no C# extension is enabled: offers to install one, or opens the page of one that is turned off */
export async function checkCSharpExtension(context: vscode.ExtensionContext): Promise<void> {
    if (hasCSharpExtension()) {
        return;
    }
    const turnedOff = turnedOffCSharpExtension(profileExtensionsFile(context.globalStorageUri));
    if (vscode.extensions.getExtension(RESHARPER_EXTENSION)) {
        await checkReSharperWithoutCSharp(context, turnedOff ?? recommendedCSharpExtension());
        return;
    }
    if (context.globalState.get<boolean>(DISMISSED_KEY)) {
        return;
    }
    if (turnedOff) {
        await showTurnedOff(context, turnedOff);
        return;
    }

    const id = recommendedCSharpExtension();
    log.info(`No C# extension installed, recommending ${id}`);

    const install = t('Install {0}', id);
    const dismiss = t("Don't Show Again");
    const choice = await vscode.window.showWarningMessage(
        t('A C# extension is needed to debug projects and update namespaces. Install {0} or {1}.',
            CSHARP_EXTENSIONS.microsoft, CSHARP_EXTENSIONS.openSource),
        install,
        dismiss
    );

    if (choice === install) {
        await vscode.commands.executeCommand('workbench.extensions.installExtension', id);
    } else if (choice === dismiss) {
        await context.globalState.update(DISMISSED_KEY, true);
    }
}

/**
 * A C# extension that is installed and turned off: Install would do nothing (#81), its page has Enable
 */
async function showTurnedOff(context: vscode.ExtensionContext, id: string): Promise<void> {
    log.info(`${id} is installed but turned off`);
    const show = t('Show {0}', id);
    const dismiss = t("Don't Show Again");
    const choice = await vscode.window.showWarningMessage(
        t('A C# extension is needed to debug projects and update namespaces. {0} is installed but turned off.', id),
        show,
        dismiss
    );
    if (choice === show) {
        await vscode.commands.executeCommand('extension.open', id);
    } else if (choice === dismiss) {
        await context.globalState.update(DISMISSED_KEY, true);
    }
}

/**
 * ReSharper for VS Code without a C# extension (JetBrains advise turning Microsoft's off): says once what stops working. The C#
 * extension is usually installed and only turned off, so the button opens its page (Enable there, or Install when it is missing)
 * instead of installing it
 */
async function checkReSharperWithoutCSharp(context: vscode.ExtensionContext, id: string): Promise<void> {
    if (context.globalState.get<boolean>(RESHARPER_DISMISSED_KEY)) {
        return;
    }

    log.info(`ReSharper for VS Code without a C# extension, pointing to ${id}`);

    const show = t('Show {0}', id);
    const dismiss = t("Don't Show Again");
    const choice = await vscode.window.showWarningMessage(
        t("ReSharper for VS Code is installed without a C# extension. This extension's refactorings, namespace updates, Attach to Process and live Error List need {0} or {1}. F5, Ctrl+F5 and Debug Tests go to ReSharper's debugger, which works only after ReSharper's setup and with its licence.",
            CSHARP_EXTENSIONS.microsoft, CSHARP_EXTENSIONS.openSource),
        show,
        dismiss
    );

    if (choice === show) {
        await vscode.commands.executeCommand('extension.open', id);
    } else if (choice === dismiss) {
        await context.globalState.update(RESHARPER_DISMISSED_KEY, true);
    }
}

/** Solutions already warned about in this window */
const omniSharpWarnedFor = new Set<string>();

/**
 * OmniSharp (muhammad-sammy.csharp's own default) cannot load .slnx files. package.json makes the
 * Roslyn language server the default (`configurationDefaults`), so this only fires when OmniSharp was
 * chosen in the settings; it offers to switch the workspace to Roslyn, which ships with the same extension.
 */
export async function checkOmniSharpForSlnx(solutionPath: string): Promise<void> {
    if (sln(solutionPath) !== '.slnx' || omniSharpWarnedFor.has(solutionPath)) {
        return;
    }

    const config = vscode.workspace.getConfiguration('dotnet');
    // undefined without a C# extension, false for Microsoft's (Roslyn is its default)
    if (config.get<boolean>('server.useOmnisharp') !== true) {
        return;
    }

    omniSharpWarnedFor.add(solutionPath);
    log.info(`OmniSharp is enabled but the solution is .slnx: ${solutionPath}`);

    const useRoslyn = t('Use Roslyn');
    const choice = await vscode.window.showWarningMessage(
        t('OmniSharp cannot load .slnx solutions, so C# IntelliSense will not work. Switch this workspace to the Roslyn language server ("dotnet.server.useOmnisharp": false)?'),
        useRoslyn
    );
    if (choice !== useRoslyn) {
        return;
    }

    await config.update('server.useOmnisharp', false, vscode.ConfigurationTarget.Workspace);

    const reload = t('Reload Window');
    if (await vscode.window.showInformationMessage(t('Reload the window to start the Roslyn language server.'), reload) === reload) {
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
}
