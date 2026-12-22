import * as fs from 'fs';
import * as path from 'path';

/**
 * .NET Aspire AppHosts: what F5 needs to know about them (docs/superpowers/plans/2026-12-17-aspire-probe.md).
 * Pure apart from reading project files: the VS Code side (messages, installed extensions) is in aspireHints.ts.
 */

/** The project file without its XML comments: a commented-out element must not count */
const withoutComments = (xml: string) => xml.replace(/<!--[\s\S]*?-->/g, '');

const APPHOST_SDK = /^Aspire\.AppHost\.Sdk(?:\/([\w.-]+))?$/i;

/** The SDKs of a project file, from `<Project Sdk="...">` and `<Sdk Name="..." Version="..." />` (with their version, when given) */
function sdkVersions(xml: string): Array<{ name: string; version?: string }> {
    const fromProject = [...xml.matchAll(/<Project\b[^>]*\bSdk\s*=\s*"([^"]+)"/gi)].flatMap(m => m[1].split(';')).map(sdk => {
        const [name, version] = sdk.trim().split('/');
        return { name, version };
    });
    const fromElements = [...xml.matchAll(/<Sdk\b([^>]*)\/?>/gi)].map(m => ({
        name: /\bName\s*=\s*"([^"]+)"/i.exec(m[1])?.[1]?.trim() ?? '',
        version: /\bVersion\s*=\s*"([^"]+)"/i.exec(m[1])?.[1]?.trim(),
    }));
    return [...fromProject, ...fromElements];
}

const APPHOST_PACKAGE = /<PackageReference\b[^>]*\b(?:Include|Update)\s*=\s*["']Aspire\.Hosting\.AppHost["'][^>]*>/gi;

/**
 * Whether a project file is an Aspire AppHost: `IsAspireHost`, the `Aspire.AppHost.Sdk` SDK (Aspire 8 to 13) or the
 * `Aspire.Hosting.AppHost` package (Aspire 17's AppHost is a plain SDK project with it). `IsAspireHost` false wins.
 */
export function isAspireAppHost(projectXml: string): boolean {
    const xml = withoutComments(projectXml);
    const isAspireHost = /<IsAspireHost>\s*(\w+)\s*<\/IsAspireHost>/i.exec(xml)?.[1];
    if (isAspireHost) {
        return isAspireHost.toLowerCase() === 'true';
    }
    return sdkVersions(xml).some(sdk => APPHOST_SDK.test(sdk.name)) || new RegExp(APPHOST_PACKAGE.source, 'i').test(xml);
}

/** Whether the AppHost project file is one (read from disk); false when it cannot be read */
export function isAspireAppHostFile(projectPath: string): boolean {
    try {
        return isAspireAppHost(fs.readFileSync(projectPath, 'utf8'));
    } catch {
        return false;
    }
}

/** The major version of a NuGet version text ("17.0.2", "[17.0.0, )"); undefined when there is none */
const majorOf = (version: string | undefined) => {
    const match = version ? /(\d+)\./.exec(version) : null;
    return match ? Number(match[1]) : undefined;
};

/** The version Directory.Packages.props (the nearest one above the project) gives the AppHost package */
export function centralAppHostVersion(projectDir: string): string | undefined {
    for (let dir = projectDir; ; dir = path.dirname(dir)) {
        const props = path.join(dir, 'Directory.Packages.props');
        if (fs.existsSync(props)) {
            try {
                const xml = withoutComments(fs.readFileSync(props, 'utf8'));
                const element = /<PackageVersion\b[^>]*\bInclude\s*=\s*["']Aspire\.Hosting\.AppHost["'][^>]*>/i.exec(xml)?.[0];
                return element ? /\bVersion\s*=\s*["']([^"']+)["']/i.exec(element)?.[1] : undefined;
            } catch {
                return undefined;
            }
        }
        if (path.dirname(dir) === dir) {
            return undefined;
        }
    }
}

/** The Aspire major version of an AppHost: from its AppHost package, else its AppHost SDK, else Directory.Packages.props */
function aspireMajorVersion(xml: string, projectDir: string): number | undefined {
    for (const element of xml.match(APPHOST_PACKAGE) ?? []) {
        const version = majorOf(/\bVersion\s*=\s*["']([^"']+)["']/i.exec(element)?.[1]);
        if (version !== undefined) {
            return version;
        }
    }
    const sdk = sdkVersions(xml).find(candidate => APPHOST_SDK.test(candidate.name) && candidate.version);
    return majorOf(sdk?.version) ?? majorOf(centralAppHostVersion(projectDir));
}

/** The first Aspire version whose C# AppHost builds only with the Aspire CLI on PATH (ASPIRE009: `AspireUseCliBundle` is on by default) */
const CLI_BUNDLE_MAJOR = 17;

/**
 * Whether the project is an AppHost that does not build without the Aspire CLI: Aspire 17 and later (an unknown version counts as
 * current), unless the project names the CLI or its bundle itself (`AspireCliPath`, `AspireCliBundlePath`)
 */
export function needsAspireCli(projectPath: string): boolean {
    let xml: string;
    try {
        xml = withoutComments(fs.readFileSync(projectPath, 'utf8'));
    } catch {
        return false;
    }
    if (!isAspireAppHost(xml) || /<(AspireCliPath|AspireCliBundlePath)>\s*\S/i.test(xml)) {
        return false;
    }
    const major = aspireMajorVersion(xml, path.dirname(projectPath));
    return major === undefined || major >= CLI_BUNDLE_MAJOR;
}

/**
 * Where the AppHost's build finds the Aspire CLI: `aspire` on PATH (on Windows with the extensions of PATHEXT), or AspireCliPath /
 * AspireCliBundlePath in the environment, which MSBuild reads as properties. Undefined when the build would fail with ASPIRE009.
 */
export function findAspireCli(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, exists: (file: string) => boolean = fs.existsSync): string | undefined {
    const named = env.AspireCliPath || env.AspireCliBundlePath;
    if (named) {
        return named;
    }
    // Windows spells it Path; the environment of a Node process on Windows is case-insensitive, a plain object is not
    const pathVariable = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
    // The path functions and PATH's delimiter of the given platform, not of the host (tests simulate another one)
    const paths = platform === 'win32' ? path.win32 : path.posix;
    const names = platform === 'win32' ? windowsCommandNames(env) : ['aspire'];
    for (const dir of pathVariable.split(paths.delimiter).filter(Boolean)) {
        for (const name of names) {
            const file = paths.join(dir, name);
            if (exists(file)) {
                return file;
            }
        }
    }
    return undefined;
}

/** Where `dotnet tool install -g` puts tools: `.dotnet/tools` below DOTNET_CLI_HOME, else below the home folder */
export function globalToolsDir(env: NodeJS.ProcessEnv, home: string): string {
    return path.join(env.DOTNET_CLI_HOME || home, '.dotnet', 'tools');
}

/** The Aspire CLI installed as a global .NET tool (`dotnet tool install -g Aspire.Cli`), whether or not its folder is on PATH */
export function globalAspireCli(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string, exists: (file: string) => boolean = fs.existsSync): string | undefined {
    // Windows: the shim may be aspire.cmd rather than aspire.exe (Aspire.Cli 17.0.2 on a GitHub runner, CI run 50670671674)
    const names = platform === 'win32' ? windowsCommandNames(env) : ['aspire'];
    return names.map(name => path.join(globalToolsDir(env, home), name)).find(file => exists(file));
}

/** `aspire` with the extensions Windows runs a command with (PATHEXT, else its default), as the shell finds it on PATH */
function windowsCommandNames(env: NodeJS.ProcessEnv): string[] {
    return ['', ...(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)].map(extension => `aspire${extension.toLowerCase()}`);
}

/** PATH with `dir` first; undefined when it is on PATH already (Windows: in any case) */
export function pathWith(pathValue: string, dir: string, platform: NodeJS.Platform): string | undefined {
    const separator = platform === 'win32' ? ';' : ':';
    const same = (a: string) => platform === 'win32' ? a.replace(/[\\/]+$/, '').toLowerCase() === dir.replace(/[\\/]+$/, '').toLowerCase() : a.replace(/\/+$/, '') === dir.replace(/\/+$/, '');
    const entries = pathValue.split(separator).filter(Boolean);
    return entries.some(same) ? undefined : [dir, ...entries].join(separator);
}

/**
 * The exact version of the AppHost's `Aspire.Hosting.AppHost` package (from the project file, else Directory.Packages.props): the Aspire
 * CLI of the same version is the one its build pairs with. Undefined for a range, a property or no package.
 */
export function aspireAppHostVersion(projectPath: string): string | undefined {
    let xml: string;
    try {
        xml = withoutComments(fs.readFileSync(projectPath, 'utf8'));
    } catch {
        return undefined;
    }
    const element = xml.match(APPHOST_PACKAGE)?.[0];
    if (!element) {
        return undefined;
    }
    const version = /\bVersion\s*=\s*["']([^"']+)["']/i.exec(element)?.[1] ?? centralAppHostVersion(path.dirname(projectPath));
    return version && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version.trim()) ? version.trim() : undefined;
}

/** Which C# and Aspire extensions are installed */
export interface InstalledExtensions {
    /** `ms-dotnettools.csharp`: the Aspire extension debugs .NET only with it (it checks this ID) */
    readonly microsoftCSharp: boolean;
    /** `microsoft-aspire.aspire-vscode` */
    readonly aspireExtension: boolean;
}

/**
 * How F5 starts an AppHost: through Microsoft's Aspire extension (`aspire` launch configuration: the debugger attaches to every
 * service DCP starts) when it and Microsoft's C# extension are installed, else as a plain `coreclr` program (the AppHost is
 * debugged, its services run without a debugger)
 */
export function appHostLauncher(installed: InstalledExtensions): 'aspire' | 'coreclr' {
    return installed.microsoftCSharp && installed.aspireExtension ? 'aspire' : 'coreclr';
}

/**
 * Whether to suggest the Aspire extension: only with Microsoft's C# extension (with the Open VSX one it would not debug the
 * services either) and until the user chose Don't Ask Again
 */
export function suggestsAspireExtension(installed: InstalledExtensions, dismissed: boolean): boolean {
    return installed.microsoftCSharp && !installed.aspireExtension && !dismissed;
}

/**
 * Opens the dashboard logged in once the AppHost logs its login URL (with the token). The first "Now listening on:" an AppHost
 * logs is the dashboard's own address, whose page asks for the token.
 */
export function dashboardBrowserAction() {
    return {
        action: 'openExternally',
        pattern: '\\bLogin to the dashboard at\\s+(https?://\\S+)',
        uriFormat: '%s',
    };
}

/**
 * The Aspire extension's launch configuration for an AppHost (`program`: its project file). With a profile that opens a browser
 * the extension opens the dashboard in the default browser (logged in); otherwise its setting aspire.dashboardBrowser decides.
 */
export function aspireLaunchConfiguration({ name, program, profile, preLaunchTask }: {
    name: string;
    program: string;
    profile: { name: string; launchBrowser: boolean } | undefined;
    preLaunchTask?: string;
}) {
    return {
        name,
        type: 'aspire',
        request: 'launch',
        program,
        ...(profile && { launchProfile: profile.name }),
        ...(profile?.launchBrowser && { dashboardBrowser: 'openExternalBrowser' }),
        ...(preLaunchTask && { preLaunchTask }),
    };
}
