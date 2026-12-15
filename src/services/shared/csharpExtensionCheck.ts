import * as vscode from 'vscode';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';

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
 * DotRush (MIT, Open VSX and Marketplace): its own Roslyn language server and `coreclr` debugger, no C# extension needed. Not a C#
 * extension for what needs Microsoft's server API (our refactorings, `dotnet.defaultSolution`): no Razor, and its server cannot load our
 * refactorings (issue #27, probe on the dotrush branch)
 */
export const DOTRUSH_EXTENSION = 'nromanov.dotrush';

const DISMISSED_KEY = 'shinobi.csharpExtensionCheck.dismissed';
const SEVERAL_DISMISSED_KEY = 'shinobi.csharpExtensionCheck.severalDismissed';

const installed = (id: string): boolean => vscode.extensions.getExtension(id) !== undefined;

/** A C# language server and the `coreclr` debugger: one of the C# extensions or DotRush */
export function hasCSharpExtension(): boolean {
    return csharpBackend() !== undefined;
}

/** Which C# backend runs: a C# extension (also when DotRush is installed too), DotRush alone, or none */
export function csharpBackend(): 'csharp' | 'dotrush' | undefined {
    if (Object.values(CSHARP_EXTENSIONS).some(installed)) {
        return 'csharp';
    }
    return installed(DOTRUSH_EXTENSION) ? 'dotrush' : undefined;
}

/** The extension to suggest: Microsoft's in VS Code, the open source one in other editors */
export function recommendedCSharpExtension(): string {
    return vscode.env.uriScheme === 'vscode' || vscode.env.uriScheme === 'vscode-insiders'
        ? CSHARP_EXTENSIONS.microsoft
        : CSHARP_EXTENSIONS.openSource;
}

/** Warns (once, until dismissed) when no C# extension is installed and offers to install one */
export async function checkCSharpExtension(context: vscode.ExtensionContext): Promise<void> {
    const backends = [...Object.values(CSHARP_EXTENSIONS), DOTRUSH_EXTENSION].filter(installed);
    if (backends.length > 1) {
        await warnSeveralBackends(context, backends);
        return;
    }
    if (hasCSharpExtension() || context.globalState.get<boolean>(DISMISSED_KEY)) {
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
 * Two C# backends side by side each run a C# language server and register the `coreclr` debugger: errors and completions show twice
 * and F5 takes either debugger. Warns once (until dismissed); disabling one for the workspace is the user's choice.
 */
async function warnSeveralBackends(context: vscode.ExtensionContext, backends: readonly string[]): Promise<void> {
    if (context.globalState.get<boolean>(SEVERAL_DISMISSED_KEY)) {
        return;
    }
    log.info(`Several C# backends installed: ${backends.join(', ')}`);
    const dismiss = t("Don't Show Again");
    const choice = await vscode.window.showWarningMessage(
        t('{0} and {1} are both enabled: each runs its own C# language server and debugger, so errors and completions show twice. Disable one of them for this workspace.',
            backends[0], backends[1]),
        dismiss
    );
    if (choice === dismiss) {
        await context.globalState.update(SEVERAL_DISMISSED_KEY, true);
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
    if (!solutionPath.toLowerCase().endsWith('.slnx') || omniSharpWarnedFor.has(solutionPath)) {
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
