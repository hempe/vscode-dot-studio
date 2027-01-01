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
 * vscode-roslyn-host: the Roslyn language server and netcoredbg as an extension with an API, no Microsoft C# tooling (not published yet:
 * the id is its manifest's `publisher.name` today). A C# provider of its own kind, see csharpBackend.ts
 */
export const ROSLYN_HOST_EXTENSION = 'placeholder.csharp-language-server';

/** The debug type of the host's debugger (netcoredbg), its `csharpLanguageServer.dotnet`; also in its API as `debugType` */
export const HOST_DEBUG_TYPE = 'csharpLanguageServer.dotnet';

/** The debug type of the host's Blazor WebAssembly debugger, its `csharpLanguageServer.blazorwasm`; in its API as `blazorWasmDebugType` */
export const HOST_BLAZOR_DEBUG_TYPE = 'csharpLanguageServer.blazorwasm';

/**
 * JetBrains' ReSharper for VS Code. JetBrains advise turning Microsoft's C# extension off next to it; it brings its own language
 * server and a `coreclr` debugger (after its setup and with a licence), but not the Roslyn server our refactorings, namespace updates,
 * Attach to Process and the Error List's live results use (probed 2026-12-19 with 2026.3.2, docs/troubleshooting.md)
 */
export const RESHARPER_EXTENSION = 'JetBrains.resharper-code';

const DISMISSED_KEY = 'shinobi.csharpExtensionCheck.dismissed';
const RESHARPER_DISMISSED_KEY = 'shinobi.csharpExtensionCheck.resharperDismissed';
const BOTH_DISMISSED_KEY = 'shinobi.csharpExtensionCheck.bothDismissed';

/**
 * The C# extension whose language server we talk to: the one that runs. With both installed (Microsoft's and the Open VSX one) only
 * one can run, and activating the other fails ("command 'csharp.changeProjectContext' already exists"), which kept the server from
 * opening a solution filter (check-unload-language-server). Before either runs: the one whose debugger works in this editor first
 * (Microsoft's in Microsoft's VS Code, the Open VSX one elsewhere), so that starting it makes it the one that runs. Which one starts
 * first is a race (VS Code's own activation can win it, and the API then shows both as active), see checkBothCSharpExtensions
 */
export function csharpExtensionInUse<T = unknown>(): vscode.Extension<T> | undefined {
    const installed = preferredCSharpExtensions().map(id => vscode.extensions.getExtension<T>(id)).filter((e): e is vscode.Extension<T> => !!e);
    return installed.find(extension => extension.isActive) ?? installed[0];
}

/** The C# extensions, the one recommended for this editor first */
function preferredCSharpExtensions(): string[] {
    const recommended = recommendedCSharpExtension();
    return [recommended, ...Object.values(CSHARP_EXTENSIONS).filter(id => id !== recommended)];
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
        const other = preferredCSharpExtensions().filter(id => id !== extension.id).map(id => vscode.extensions.getExtension<T>(id)).find(found => !!found);
        if (!other) {
            throw error;
        }
        return other.isActive ? other.exports : await other.activate();
    }
}

/** Whether a C# provider is installed: one of the C# extensions, or the host (vscode-roslyn-host) */
export function hasCSharpExtension(): boolean {
    return [...Object.values(CSHARP_EXTENSIONS), ROSLYN_HOST_EXTENSION].some(id => vscode.extensions.getExtension(id) !== undefined);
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
 * The ids (lowercase) a list of installed extensions (a profile's `extensions.json`) names whose folder in `home` is there and not in
 * `.obsolete`; `everyProfile`: the ones installed for every profile ("Apply Extension to all Profiles"). Undefined when the list cannot
 * be read
 */
function readInstalled(list: string, home: string, obsolete: Set<string>): { ids: Set<string>; everyProfile: Set<string> } | undefined {
    let entries: unknown;
    try {
        entries = JSON.parse(fs.readFileSync(list, 'utf8'));
    } catch {
        return undefined;
    }
    const ids = new Set<string>();
    const everyProfile = new Set<string>();
    for (const entry of Array.isArray(entries) ? entries : []) {
        const { identifier, relativeLocation, metadata } = entry as { identifier?: { id?: unknown }; relativeLocation?: unknown; metadata?: { isApplicationScoped?: unknown } };
        if (typeof identifier?.id === 'string' && typeof relativeLocation === 'string'
            && !obsolete.has(relativeLocation) && fs.existsSync(path.join(home, relativeLocation))) {
            ids.add(identifier.id.toLowerCase());
            if (metadata?.isApplicationScoped === true) {
                everyProfile.add(identifier.id.toLowerCase());
            }
        }
    }
    return { ids, everyProfile };
}

/**
 * VS Code's profiles other than the default one, from `storage.json` in the default profile's global storage folder: the folder of
 * each (`User/profiles/<location>`) and whether it uses the default profile's extensions. None where it cannot be read
 */
function otherProfiles(globalStorageFolder: string | undefined): { folder: string; defaultExtensions: boolean }[] {
    if (!globalStorageFolder) {
        return [];
    }
    try {
        const storage = JSON.parse(fs.readFileSync(path.join(globalStorageFolder, 'storage.json'), 'utf8')) as { userDataProfiles?: unknown };
        return (Array.isArray(storage.userDataProfiles) ? storage.userDataProfiles as unknown[] : [])
            .filter((profile): profile is { location: string; useDefaultFlags?: { extensions?: unknown } } =>
                typeof (profile as { location?: unknown } | null)?.location === 'string')
            .map(profile => ({
                folder: path.isAbsolute(profile.location) ? profile.location : path.join(path.dirname(globalStorageFolder), 'profiles', profile.location),
                defaultExtensions: profile.useDefaultFlags?.extensions === true,
            }));
    } catch {
        return [];
    }
}

/** A C# extension that is installed but not enabled in this window */
export interface DisabledCSharpExtension {
    id: string;
    /**
     * True: installed in this window's profile and turned off. False: installed in some of VS Code's profiles only; VS Code does not
     * tell an extension which profile its window uses, so it may be turned off here or not installed in this profile
     */
    known: boolean;
}

/**
 * The C# extension that is installed but not enabled (the recommended one first), or undefined. The API lists enabled extensions only;
 * the extensions folder's `extensions.json` (next to the enabled extensions installed there, this one included) lists the ones
 * installed in the default profile, and each other profile has a list of its own (`User/profiles/<location>/extensions.json`, none
 * while nothing is installed in it). An entry counts only while its folder is there and not in `.obsolete` (uninstalled, removed at a
 * later start). The extension host gets the default profile's global storage folder whatever profile its window uses (checked in
 * Code - OSS 1.138), so with other profiles of which only some have the extension it cannot say "turned off" for sure (`known` false).
 * Undefined where the lists cannot be read (a development host whose other extensions are built in, a remote window): Install then.
 * `globalStorageFolder`: the folder of the context's `globalStorageUri` (`User/globalStorage`, whose `storage.json` lists the profiles)
 */
export function turnedOffCSharpExtension(globalStorageFolder?: string): DisabledCSharpExtension | undefined {
    const profiles = otherProfiles(globalStorageFolder);
    const inEvery = new Set<string>();
    const inSome = new Set<string>();
    for (const home of new Set(vscode.extensions.all.map(extension => path.dirname(extension.extensionPath)))) {
        const obsolete = readObsolete(home);
        const defaults = readInstalled(path.join(home, 'extensions.json'), home, obsolete);
        if (!defaults) {
            continue; // not an extensions folder (built-in extensions, a development copy)
        }
        const lists = [defaults.ids, ...profiles.map(profile => profile.defaultExtensions
            ? defaults.ids
            : new Set([...readInstalled(path.join(profile.folder, 'extensions.json'), home, obsolete)?.ids ?? [], ...defaults.everyProfile]))];
        for (const id of new Set(lists.flatMap(ids => [...ids]))) {
            inSome.add(id);
            if (lists.every(ids => ids.has(id))) {
                inEvery.add(id);
            }
        }
    }
    const ordered = preferredCSharpExtensions();
    const certain = ordered.find(id => inEvery.has(id));
    if (certain) {
        return { id: certain, known: true };
    }
    const maybe = ordered.find(id => inSome.has(id));
    return maybe ? { id: maybe, known: false } : undefined;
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
    if (Object.values(CSHARP_EXTENSIONS).every(id => vscode.extensions.getExtension(id) !== undefined)) {
        await checkBothCSharpExtensions(context);
        return;
    }
    if (hasCSharpExtension()) {
        return;
    }
    const turnedOff = turnedOffCSharpExtension(context.globalStorageUri && path.dirname(context.globalStorageUri.fsPath));
    if (vscode.extensions.getExtension(RESHARPER_EXTENSION)) {
        await checkReSharperWithoutCSharp(context, turnedOff?.id ?? recommendedCSharpExtension());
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
 * Both C# extensions enabled: only one runs in a window, the one VS Code starts first, and that changes from one start to the next
 * (probe/both-csharp-extensions, 2026-12-25: in Microsoft's VS Code the Open VSX one won 1 start in 7, and F5 then ran netcoredbg
 * without the launch profile's environment; in Code - OSS Microsoft's won every start, and F5 started nothing: its debugger refuses
 * to run outside Microsoft's VS Code). The extension API can't tell which one won (both show as active, with exports), so this says
 * once which one to keep: the one for this editor (recommendedCSharpExtension). Show opens the other's page, where Disable turns it off
 */
async function checkBothCSharpExtensions(context: vscode.ExtensionContext): Promise<void> {
    if (context.globalState.get<boolean>(BOTH_DISMISSED_KEY)) {
        return;
    }
    const [keep, other] = preferredCSharpExtensions();
    log.info(`Both C# extensions are enabled, recommending to keep ${keep} and turn off ${other}`);
    const show = t('Show {0}', other);
    const dismiss = t("Don't Show Again");
    const choice = await vscode.window.showWarningMessage(
        t('Both C# extensions are turned on: {0} and {1}. Only one of them runs in a window, and which one can change with every start, so F5 may use the other debugger or not start at all. Keep {0}, the one for this editor, and turn off {1}.',
            keep, other),
        show,
        dismiss
    );
    if (choice === show) {
        await vscode.commands.executeCommand('extension.open', other);
    } else if (choice === dismiss) {
        await context.globalState.update(BOTH_DISMISSED_KEY, true);
    }
}

/**
 * A C# extension that is installed and turned off: Install would do nothing (#81), its page has Enable. Installed in another profile
 * only, or turned off in this one (which cannot be told apart): its page has Install or Enable, whichever this profile needs
 */
async function showTurnedOff(context: vscode.ExtensionContext, { id, known }: DisabledCSharpExtension): Promise<void> {
    log.info(known ? `${id} is installed but turned off` : `${id} is installed in another profile, or turned off in this one`);
    const show = t('Show {0}', id);
    const dismiss = t("Don't Show Again");
    const choice = await vscode.window.showWarningMessage(
        known
            ? t('A C# extension is needed to debug projects and update namespaces. {0} is installed but turned off.', id)
            : t('A C# extension is needed to debug projects and update namespaces. {0} is not turned on in this VS Code profile: its page installs or enables it.', id),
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
