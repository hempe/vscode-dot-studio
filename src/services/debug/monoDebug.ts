import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { download, DownloadCancelled } from '../grpc/download';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';

const log = logger('MonoDebug');
const execFileAsync = promisify(execFile);

/** Microsoft's Mono Debug extension: provides the `mono` debug type that runs and debugs .NET Framework programs on Linux and macOS */
export const MONO_DEBUG_EXTENSION = 'ms-vscode.mono-debug';

/**
 * Microsoft unpublished Mono Debug from the VS Code Marketplace on 2026-11-16 (its repository is archived), so installing it
 * by ID fails in Microsoft's VS Code. Open VSX still has its last version, built from Microsoft's repository: we download
 * that exact file and check it against the SHA-256 below before installing it. The same pin is in
 * `scripts/spikes/playwright/ci-install-csharp.mjs`.
 */
export const MONO_DEBUG_VERSION = '0.16.3';
export const MONO_DEBUG_OPEN_VSX_PAGE = 'https://open-vsx.org/extension/ms-vscode/mono-debug';
export const MONO_DEBUG_VSIX_URL =
    `https://open-vsx.org/api/ms-vscode/mono-debug/${MONO_DEBUG_VERSION}/file/ms-vscode.mono-debug-${MONO_DEBUG_VERSION}.vsix`;
export const MONO_DEBUG_VSIX_SHA256 = 'a9a6b460583f81f96077bdec636671058ca89fd4b4b07fec3c77a2bcf60deace';

/** Splits a launch profile's `commandLineArgs` into arguments, honouring double quotes */
export function splitArguments(commandLine: string | undefined): string[] {
    const args: string[] = [];
    for (const match of (commandLine ?? '').matchAll(/"([^"]*)"|(\S+)/g)) {
        args.push(match[1] ?? match[2]);
    }
    return args;
}

async function hasMono(): Promise<boolean> {
    try {
        await execFileAsync('mono', ['--version']);
        return true;
    } catch {
        return false;
    }
}

/**
 * Makes sure a .NET Framework project can run here: the `mono` runtime and the Mono Debug extension.
 * Tells the user what is missing (and offers to install the extension); returns whether to go on.
 */
export async function ensureMonoDebugging(options: { expectedSha256?: string; extensionWaitMs?: number } = {}): Promise<boolean> {
    if (!await hasMono()) {
        log.warn('mono was not found on the PATH');
        void vscode.window.showErrorMessage(
            t('Running .NET Framework projects on this system needs Mono. Install it with your package manager so that the `mono` command works.'));
        return false;
    }
    if (vscode.extensions.getExtension(MONO_DEBUG_EXTENSION)) {
        return true;
    }

    const install = t('Install {0}', MONO_DEBUG_EXTENSION);
    const choice = await vscode.window.showWarningMessage(
        t('Running and debugging .NET Framework projects on this system needs the Mono Debug extension ({0}).', MONO_DEBUG_EXTENSION),
        install
    );
    if (choice !== install) {
        return false;
    }
    const waitMs = options.extensionWaitMs ?? EXTENSION_WAIT_MS;
    try {
        // VSCodium and other editors with the Open VSX gallery still find it by ID
        await vscode.commands.executeCommand('workbench.extensions.installExtension', MONO_DEBUG_EXTENSION);
        if (await monoDebugRegistered(waitMs)) {
            return true;
        }
    } catch (error) {
        log.warn(`Installing ${MONO_DEBUG_EXTENSION} by ID failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return installMonoDebugFromOpenVsx(options.expectedSha256 ?? MONO_DEBUG_VSIX_SHA256, waitMs);
}

/** How long an installed Mono Debug may take to reach this extension host */
const EXTENSION_WAIT_MS = 10000;

/**
 * Whether Mono Debug is there, waiting up to `timeoutMs` for it: the install command resolves once the extension is installed, the
 * extension host learns of it a moment later (`extensions.onDidChange`)
 */
function monoDebugRegistered(timeoutMs: number): Promise<boolean> {
    const present = () => vscode.extensions.getExtension(MONO_DEBUG_EXTENSION) !== undefined;
    if (present()) {
        return Promise.resolve(true);
    }
    return new Promise(resolve => {
        const done = () => {
            clearTimeout(timer);
            subscription.dispose();
            resolve(present());
        };
        const subscription = vscode.extensions.onDidChange(() => {
            if (present()) {
                done();
            }
        });
        const timer = setTimeout(done, timeoutMs);
    });
}

/** Downloads the pinned Mono Debug .vsix from Open VSX, checks its SHA-256 and installs it; reports what went wrong */
async function installMonoDebugFromOpenVsx(expectedSha256: string, waitMs: number): Promise<boolean> {
    let vsix: Buffer;
    try {
        vsix = await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: t('Downloading Mono Debug {0} from Open VSX...', MONO_DEBUG_VERSION),
            cancellable: true,
        }, (_progress, token) => download(MONO_DEBUG_VSIX_URL, { token, timeoutMs: 120000, maxBytes: 50 * 1024 * 1024 }));
    } catch (error) {
        if (error instanceof DownloadCancelled) {
            return false;
        }
        const reason = error instanceof Error ? error.message : String(error);
        log.error(`Downloading ${MONO_DEBUG_VSIX_URL} failed: ${reason}`);
        void vscode.window.showErrorMessage(t(
            'Could not download the Mono Debug extension from Open VSX ({0}). Download its .vsix from {1} and install it with the command Extensions: Install from VSIX.',
            reason, MONO_DEBUG_OPEN_VSX_PAGE));
        return false;
    }

    const actual = createHash('sha256').update(vsix).digest('hex');
    if (actual !== expectedSha256) {
        log.error(`${MONO_DEBUG_VSIX_URL} has the SHA-256 ${actual}, expected ${expectedSha256}: not installed`);
        void vscode.window.showErrorMessage(t(
            'The downloaded Mono Debug extension does not have the expected SHA-256 checksum, so it was not installed. Get it from {0}.',
            MONO_DEBUG_OPEN_VSX_PAGE));
        return false;
    }

    // A folder of our own (only we can use it) in the temp folder, removed afterwards
    const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shinobi-mono-debug-'));
    try {
        const file = path.join(folder, `${MONO_DEBUG_EXTENSION}-${MONO_DEBUG_VERSION}.vsix`);
        await fs.promises.writeFile(file, vsix);
        await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        log.error(`Installing the Mono Debug .vsix failed: ${reason}`);
        void vscode.window.showErrorMessage(t('Could not install the Mono Debug extension: {0}', reason));
        return false;
    } finally {
        await fs.promises.rm(folder, { recursive: true, force: true });
    }
    return monoDebugRegistered(waitMs);
}
