import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { t } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { SolutionService } from '../../solution/solutionService';
import { InstalledSdk, RollForward, SdkPin, clearSdkPin, findGlobalJson, parseListSdks, pinSdk, readSdkPin } from './globalJson';

const log = logger('SelectSdk');

/** What Select .NET SDK needs from VS Code, dotnet and the files; replaced in tests */
export interface SelectSdkDeps {
    /** The solution's folder (else the workspace folder) and its name */
    solution(): { folder: string; name: string } | undefined;
    /** `dotnet <args>` in `cwd`: its output, or undefined when it failed */
    dotnet(args: string[], cwd: string): Promise<string | undefined>;
    exists(file: string): boolean;
    read(file: string): string;
    write(file: string, text: string): void;
    remove(file: string): void;
    pick<T extends vscode.QuickPickItem>(items: T[], options: { title: string; placeHolder: string; active?: T }): Promise<T | undefined>;
    /** A message with buttons; the button chosen */
    say(message: string, error: boolean, ...buttons: string[]): Promise<string | undefined>;
    reloadWindow(): Promise<void>;
}

type SdkItem = vscode.QuickPickItem & { readonly version?: string; readonly clear?: true };
type RollForwardItem = vscode.QuickPickItem & { readonly rollForward: RollForward };

/** The roll-forward policies offered, in global.json's words, with what each does (Microsoft's docs, in plain words) */
const POLICIES: readonly { readonly rollForward: RollForward; readonly detail: () => string }[] = [
    { rollForward: 'latestFeature', detail: () => t('The newest installed feature band and patch of this major and minor version') },
    { rollForward: 'latestPatch', detail: () => t('The newest installed patch of this feature band') },
    { rollForward: 'patch', detail: () => t("This version, or its newest patch when it is not installed (dotnet's default)") },
    { rollForward: 'latestMinor', detail: () => t('The newest installed minor version of this major version') },
    { rollForward: 'latestMajor', detail: () => t('The newest installed SDK, this version or later') },
    { rollForward: 'disable', detail: () => t('Exactly this version') },
];

/**
 * Select .NET SDK... (#176): lists the installed SDKs (`dotnet --list-sdks`), shows the one global.json pins and the one in use, and
 * writes the picked version with a roll-forward policy into the global.json dotnet uses for the solution (the nearest one in the
 * solution's folder or above it; a new one next to the solution when there is none). "No pin" takes the pin out again.
 */
export async function selectSdk(deps: SelectSdkDeps = vscodeDeps): Promise<void> {
    const solution = deps.solution();
    if (!solution) {
        await deps.say(t('Open a solution first.'), true);
        return;
    }
    const sdks = parseListSdks(await deps.dotnet(['--list-sdks'], solution.folder) ?? '');
    if (sdks.length === 0) {
        await deps.say(t('No .NET SDK was found: dotnet --list-sdks listed none.'), true);
        return;
    }
    const found = findGlobalJson(solution.folder, deps.exists);
    const text = found ? deps.read(found) : undefined;
    const pin = text === undefined ? {} : readSdkPin(text);
    if (found && pin === undefined) {
        await deps.say(t('{0} is not valid JSON; fix it first.', found), true);
        return;
    }
    // dotnet --version fails when global.json asks for an SDK that is not installed (and rolling forward finds none)
    const inUse = (await deps.dotnet(['--version'], solution.folder))?.trim() || undefined;

    const picked = await deps.pick(sdkItems(sdks, pin ?? {}, inUse), {
        title: t('.NET SDK for {0}', solution.name),
        placeHolder: currentText(pin ?? {}, inUse, found, solution.folder),
    });
    if (!picked) {
        return;
    }
    if (picked.clear) {
        await clear(found!, text!, solution.folder, deps);
        return;
    }
    const policies: RollForwardItem[] = POLICIES.map(policy => ({
        label: policy.rollForward,
        description: policy.rollForward === pin?.rollForward ? t('(current)') : undefined,
        detail: policy.detail(),
        rollForward: policy.rollForward,
    }));
    const current = policies.find(item => item.rollForward === pin?.rollForward) ?? policies[0];
    const policy = await deps.pick(policies, {
        title: t('Roll forward from {0}', picked.version!),
        placeHolder: t('Which SDK dotnet may use instead when {0} is not installed or a newer one is', picked.version!),
        active: current,
    });
    if (!policy) {
        return;
    }
    const file = found ?? path.join(solution.folder, 'global.json');
    deps.write(file, pinSdk(text, picked.version!, policy.rollForward));
    log.info(`${file}: sdk ${picked.version}, rollForward ${policy.rollForward}`);
    await offerReload(deps, t('{0} pins the .NET SDK {1} (rollForward: {2}). Reload the window so that the C# extension uses it too.',
        shown(file, solution.folder), picked.version!, policy.rollForward));
}

function sdkItems(sdks: readonly InstalledSdk[], pin: SdkPin, inUse: string | undefined): SdkItem[] {
    const marks = (version: string) => [
        version === pin.version ? t('pinned in global.json') : undefined,
        version === inUse ? t('in use') : undefined,
    ].filter(Boolean).join(', ') || undefined;
    const items: SdkItem[] = sdks.map(sdk => ({ label: sdk.version, description: marks(sdk.version), detail: sdk.folder, version: sdk.version }));
    if (pin.version && !sdks.some(sdk => sdk.version === pin.version)) {
        items.unshift({ label: pin.version, description: t('pinned in global.json, not installed'), version: pin.version });
    }
    if (pin.version) {
        items.push({ label: t('No pin'), description: t('takes sdk.version out of global.json: dotnet uses the newest SDK'), clear: true });
    }
    return items;
}

function currentText(pin: SdkPin, inUse: string | undefined, file: string | undefined, folder: string): string {
    if (pin.version && file) {
        return inUse
            ? t('{0} pins {1} (rollForward: {2}); {3} is in use', shown(file, folder), pin.version, pin.rollForward ?? 'patch', inUse)
            : t('{0} pins {1} (rollForward: {2}), which is not installed', shown(file, folder), pin.version, pin.rollForward ?? 'patch');
    }
    return inUse ? t('No global.json pins an SDK; {0} is in use, the newest installed', inUse) : t('No global.json pins an SDK');
}

async function clear(file: string, text: string, folder: string, deps: SelectSdkDeps): Promise<void> {
    const rest = clearSdkPin(text);
    if (rest === undefined) {
        deps.remove(file);
        log.info(`${file} removed: it pinned only the SDK`);
        await offerReload(deps, t('{0} was removed: it held only the SDK pin. dotnet now uses the newest SDK.', shown(file, folder)));
        return;
    }
    deps.write(file, rest);
    log.info(`${file}: the SDK pin taken out`);
    await offerReload(deps, t('{0} no longer pins a .NET SDK: dotnet now uses the newest SDK.', shown(file, folder)));
}

async function offerReload(deps: SelectSdkDeps, message: string): Promise<void> {
    const reload = t('Reload Window');
    if (await deps.say(message, false, reload) === reload) {
        await deps.reloadWindow();
    }
}

/** The file as the messages name it: relative to the solution's folder when it is in it or above it */
function shown(file: string, folder: string): string {
    return path.relative(folder, file) || file;
}

export const vscodeDeps: SelectSdkDeps = {
    solution: () => {
        const solutionPath = SolutionService.getActiveSolution()?.solutionPath;
        if (solutionPath) {
            return { folder: path.dirname(solutionPath), name: path.basename(solutionPath) };
        }
        const folder = vscode.workspace.workspaceFolders?.[0];
        return folder && { folder: folder.uri.fsPath, name: folder.name };
    },
    dotnet: (args, cwd) => new Promise(resolve => {
        execFile('dotnet', args, { cwd, timeout: 30000, env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' } },
            (error, stdout) => resolve(error ? undefined : stdout));
    }),
    exists: file => fs.existsSync(file),
    read: file => fs.readFileSync(file, 'utf8'),
    write: (file, text) => fs.writeFileSync(file, text, 'utf8'),
    remove: file => fs.rmSync(file, { force: true }),
    pick: (items, options) => new Promise(resolve => {
        const quickPick = vscode.window.createQuickPick<typeof items[number]>();
        quickPick.title = options.title;
        quickPick.placeholder = options.placeHolder;
        quickPick.items = items;
        if (options.active) {
            quickPick.activeItems = [options.active];
        }
        let picked: typeof items[number] | undefined;
        quickPick.onDidAccept(() => { picked = quickPick.selectedItems[0]; quickPick.hide(); });
        quickPick.onDidHide(() => { quickPick.dispose(); resolve(picked); });
        quickPick.show();
    }),
    say: (message, error, ...buttons) => Promise.resolve(error ? vscode.window.showErrorMessage(message, ...buttons) : vscode.window.showInformationMessage(message, ...buttons)),
    reloadWindow: async () => { await vscode.commands.executeCommand('workbench.action.reloadWindow'); },
};
