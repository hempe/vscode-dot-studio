import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { t } from '../../../core/i18n';
import { CSHARP_EXTENSIONS } from '../../shared/csharpExtensionCheck';
import { csharpBackendKind } from '../../shared/csharpBackend';
import { whenDotnet } from '../../shared/dotnetPresence';

const log = logger('NetcoredbgCheck');

const TROUBLESHOOTING = 'https://github.com/hempe/vscode-dot-studio/blob/master/docs/troubleshooting.md#c-editing-and-debugging';

/** Mach-O: the 64-bit magic (little endian, as Apple's CPUs and Intel's store it) and the CPU type of arm64 */
const MH_MAGIC_64 = 0xfeedfacf;
const CPU_TYPE_ARM64 = 0x0100000c;

/**
 * Why the Open VSX C# extension's netcoredbg can't start: `notExecutable` when the file lacks the execute permission (its macOS .vsix
 * files store it as -rw-r--r--, muhammad-sammy.csharp 11.10.5, #192), `appleSiliconOnly` when an Intel Mac has the arm64 build (its
 * darwin-x64 .vsix carries the same arm64 file as the darwin-arm64 one)
 */
export type NetcoredbgProblem = 'notExecutable' | 'appleSiliconOnly';

/** The debugger of the Open VSX C# extension, as it starts it: `<extension>/.debugger/netcoredbg/netcoredbg[.exe]` */
export function netcoredbgFile(extensionPath: string, platform: NodeJS.Platform = process.platform): string {
    return path.join(extensionPath, '.debugger', 'netcoredbg', platform === 'win32' ? 'netcoredbg.exe' : 'netcoredbg');
}

/** Whether the file is a thin 64-bit Mach-O for arm64 (a universal file has another magic and runs on both) */
function isArm64MachO(file: string): boolean {
    let fd: number | undefined;
    try {
        fd = fs.openSync(file, 'r');
        const header = Buffer.alloc(8);
        return fs.readSync(fd, header, 0, 8, 0) === 8 && header.readUInt32LE(0) === MH_MAGIC_64 && header.readUInt32LE(4) === CPU_TYPE_ARM64;
    } catch {
        return false;
    } finally {
        if (fd !== undefined) {
            fs.closeSync(fd);
        }
    }
}

/** An Intel Mac (not an Apple silicon one running an x64 VS Code under Rosetta, which runs arm64 files too) */
function isIntelMac(arch: string, cpuModel: string | undefined): boolean {
    return arch === 'x64' && /intel/i.test(cpuModel ?? '');
}

/**
 * What stops netcoredbg from starting on this system, or undefined (also on Windows, which has no execute permission, and when the
 * file is missing: then it is not the debugger this check knows)
 */
export function netcoredbgProblem(
    file: string,
    platform: NodeJS.Platform = process.platform,
    arch: string = process.arch,
    cpuModel: string | undefined = os.cpus()[0]?.model,
): NetcoredbgProblem | undefined {
    if (platform === 'win32') {
        return undefined;
    }
    let mode: number;
    try {
        mode = fs.statSync(file).mode;
    } catch {
        return undefined;
    }
    if (platform === 'darwin' && isIntelMac(arch, cpuModel) && isArm64MachO(file)) {
        return 'appleSiliconOnly';
    }
    return (mode & 0o111) === 0 ? 'notExecutable' : undefined;
}

/**
 * Gives the file the execute permission (`chmod +x`), only when it is the netcoredbg of the extension in `extensionPath` (by its real
 * path, so a link can't point the change elsewhere)
 */
export async function makeNetcoredbgExecutable(extensionPath: string, platform: NodeJS.Platform = process.platform): Promise<void> {
    const file = fs.realpathSync(netcoredbgFile(extensionPath, platform));
    const expected = netcoredbgFile(fs.realpathSync(extensionPath), platform);
    if (file !== expected) {
        throw new Error(t("{0} is not the debugger in the C# extension's folder ({1}).", file, expected));
    }
    const { mode } = await fs.promises.stat(file);
    await fs.promises.chmod(file, (mode & 0o7777) | 0o111);
}

/**
 * The folder of the Open VSX C# extension when it is the debugger of `coreclr` (Microsoft's not installed), else undefined. Not the
 * host's netcoredbg: the host downloads its own and checks it itself
 */
function openVsxExtensionPath(): string | undefined {
    return csharpBackendKind() === 'openSource' ? vscode.extensions.getExtension(CSHARP_EXTENSIONS.openSource)?.extensionPath : undefined;
}

/** The notification on screen, so the activation and an F5 right after it don't show two */
let showing: Promise<void> | undefined;

/**
 * After Fix It. On macOS F5 may still start nothing: on GitHub's Apple silicon runners the executable netcoredbg still started no session,
 * no message either, a second cause not found yet (its files are signed, built for arm64 and link only system libraries; #192). So
 * there it says so instead of promising F5
 */
async function fixed(platform: NodeJS.Platform, learnMore: string): Promise<void> {
    if (platform !== 'darwin') {
        void vscode.window.showInformationMessage(t('The C# extension\'s debugger is executable now. Start debugging again.'));
        return;
    }
    const choice = await vscode.window.showWarningMessage(
        t("The C# extension's debugger is executable now, but on macOS F5 may still start nothing: the Mac debugger of {0} has a second problem that is not found yet. Microsoft's C# extension ({1}) debugs on macOS.",
            CSHARP_EXTENSIONS.openSource, CSHARP_EXTENSIONS.microsoft),
        learnMore);
    if (choice === learnMore) {
        await vscode.env.openExternal(vscode.Uri.parse(TROUBLESHOOTING));
    }
}

async function warn(extensionPath: string, file: string, problem: NetcoredbgProblem, platform: NodeJS.Platform): Promise<void> {
    const learnMore = t('Learn More');
    if (problem === 'appleSiliconOnly') {
        const choice = await vscode.window.showErrorMessage(
            t("F5 can't start: the debugger of the C# extension {0} (netcoredbg) is built for Apple silicon and can't run on this Mac's Intel processor.",
                CSHARP_EXTENSIONS.openSource),
            learnMore);
        if (choice === learnMore) {
            await vscode.env.openExternal(vscode.Uri.parse(TROUBLESHOOTING));
        }
        return;
    }
    const fixIt = t('Fix It');
    const choice = await vscode.window.showErrorMessage(
        t("F5 can't start: the debugger of the C# extension {0} (netcoredbg) is not executable, its install left out the execute permission. Fix It makes this one file executable: {1}",
            CSHARP_EXTENSIONS.openSource, file),
        fixIt, learnMore);
    if (choice === learnMore) {
        await vscode.env.openExternal(vscode.Uri.parse(TROUBLESHOOTING));
    } else if (choice === fixIt) {
        try {
            await makeNetcoredbgExecutable(extensionPath);
            log.info(`Made ${file} executable`);
        } catch (error) {
            log.error(`Making ${file} executable failed:`, error);
            void vscode.window.showErrorMessage(t("Couldn't make the C# extension's debugger executable: {0}", error instanceof Error ? error.message : String(error)));
            return;
        }
        await fixed(platform, learnMore);
    }
}

/**
 * Checks the Open VSX C# extension's netcoredbg and says why F5 can't start when it can't run (#192). The start never waits for it:
 * the promise (for tests) ends when the notification is answered or closed
 */
export function checkNetcoredbg(platform: NodeJS.Platform = process.platform): Promise<void> {
    if (showing) {
        return showing;
    }
    const extensionPath = platform === 'win32' ? undefined : openVsxExtensionPath();
    const file = extensionPath && netcoredbgFile(extensionPath);
    const problem = file ? netcoredbgProblem(file, platform) : undefined;
    if (!extensionPath || !file || !problem) {
        return Promise.resolve();
    }
    log.warn(`netcoredbg can't start (${problem}): ${file}`);
    showing = warn(extensionPath, file, problem, platform)
        .catch(error => log.error('Prompt failed:', error))
        .finally(() => { showing = undefined; });
    return showing;
}

/** Every `coreclr` start (F5, the Run view, the Solution Explorer's starts) checks netcoredbg first; the configuration is unchanged */
export class NetcoredbgDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
    resolveDebugConfiguration(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (!config.noDebug) {
            void checkNetcoredbg();
        }
        return config;
    }
}

/**
 * Before every `coreclr` start, and once the window is a .NET one (macOS and Linux; not in a folder whose .xml or .http file
 * activated us, #144)
 */
export function registerNetcoredbgCheck(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.debug.registerDebugConfigurationProvider('coreclr', new NetcoredbgDebugConfigurationProvider()),
        whenDotnet(() => void checkNetcoredbg()),
    );
}
