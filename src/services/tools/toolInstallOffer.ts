import * as vscode from 'vscode';
import { t } from '../../core/i18n';
import { abortSignalOf } from '../../core/abortSignal';
import { workspaceFolderOf } from '../solution/workspaceFolders';
import { findTool, installTool, restoreTools, ToolScope } from './dotnetTools';

/**
 * The one way the extension's features get a .NET tool they need (Entity Framework's dotnet-ef, dotnet-svcutil, the
 * scaffolding generator): a tool that is there is used; one the repository's manifest lists but this machine has not
 * restored (a fresh clone) is restored; else the user is asked to install it for the repository (into the tool manifest,
 * so the whole team gets the same version) or globally.
 */

export interface OutputLike {
    appendLine(text: string): void;
    show(): void;
}

let output: vscode.OutputChannel | undefined;

/** The output of `dotnet tool` commands the extension runs */
export function toolsOutput(): OutputLike {
    return output ??= vscode.window.createOutputChannel('Shinobi .NET Studio: .NET Tools');
}

export interface ToolRequest {
    /** The tool's package id (`dotnet-ef`) */
    readonly packageId: string;
    /** Where the tool will run (a project's folder): its manifest is found from there */
    readonly cwd: string;
    /** Why the feature needs it, asked before an install */
    readonly question: string;
    /** Where the CLI output goes; the .NET Tools output by default */
    readonly output?: () => OutputLike;
    /**
     * Where the tool may be installed; both by default. A tool that must be on PATH (the Aspire CLI, which an AppHost's build looks
     * for as `aspire`) is global only: a tool found in another scope then does not count.
     */
    readonly scopes?: readonly ToolScope[];
    /** The version to install (else the newest stable one) */
    readonly version?: string;
}

/** `dotnet tool restore` in `cwd` with a progress notification; a failure is reported with a button to the output */
export async function restoreWithProgress(cwd: string, out: OutputLike = toolsOutput()): Promise<boolean> {
    const restored = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Restoring .NET tools...'), cancellable: true },
        (_progress, token) => restoreTools(cwd, undefined, abortSignalOf(token)));
    out.appendLine(restored.output);
    if (restored.cancelled) {
        return false;
    }
    if (restored.code !== 0) {
        void showFailure(t('Restoring the .NET tools failed.'), out);
        return false;
    }
    return true;
}

export async function showFailure(message: string, out: OutputLike = toolsOutput()): Promise<void> {
    const showOutput = t('Show Output');
    if (await vscode.window.showErrorMessage(message, showOutput) === showOutput) {
        out.show();
    }
}

/** Where the tool is (local: through the repository's manifest; global), or undefined when it is not there and was not installed */
export async function ensureTool(request: ToolRequest): Promise<ToolScope | undefined> {
    const out = (request.output ?? toolsOutput)();
    const scopes = request.scopes ?? ['local', 'global'];
    const any = await findTool(request.packageId, request.cwd);
    const found = any && scopes.includes(any.scope) ? any : undefined;
    if (found?.restored) {
        return found.scope;
    }
    if (found) {
        return await restoreWithProgress(request.cwd, out) ? found.scope : undefined;
    }

    const local = t('Install for this Repository');
    const global = t('Install Globally');
    const choice = await vscode.window.showWarningMessage(request.question, { modal: true },
        ...(scopes.includes('local') ? [local] : []), ...(scopes.includes('global') ? [global] : []));
    if (choice !== local && choice !== global) {
        return undefined;
    }
    const scope: ToolScope = choice === local ? 'local' : 'global';
    const manifestDir = workspaceFolderOf(request.cwd)?.uri.fsPath ?? request.cwd;
    // Cancellable: a feed that accepts and never answers holds the install for minutes (NuGet's own timeouts)
    const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: t('Installing {0}...', request.packageId), cancellable: true },
        (_progress, token) => installTool(request.packageId, scope, { cwd: request.cwd, manifestDir, signal: abortSignalOf(token), ...(request.version && { version: request.version }) }));
    out.appendLine(result.output);
    if (result.cancelled) {
        return undefined;
    }
    if (result.code !== 0) {
        void showFailure(t('Installing {0} failed.', request.packageId), out);
        return undefined;
    }
    return scope;
}
