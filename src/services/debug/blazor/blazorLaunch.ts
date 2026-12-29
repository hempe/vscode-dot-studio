import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { blazorWebAssemblyKind } from '../../../parsers/projectKind';
import { logger } from '../../../core/logger';
import { LaunchProfile } from '../launch/launchProfiles';
import { launchProfileSettings } from '../run/runWithoutDebugger';
import { ChromiumBrowser } from './chromiumBrowser';

const log = logger('BlazorLaunch');

export type BlazorKind = 'standalone' | 'hosted';

/** The C# extension's debug type for Blazor WebAssembly: the app, the browser and the debugger of its .NET code in the browser */
export const BLAZOR_DEBUG_TYPE = 'blazorwasm';

/** The page the browser opens: the profile's first applicationUrl, with its launchUrl (relative to it, or absolute) */
export function profileUrl(profile: LaunchProfile | undefined): string | undefined {
    const base = profile?.applicationUrl?.split(';').map(url => url.trim()).find(Boolean);
    const launchUrl = profile?.launchUrl?.trim();
    if (launchUrl && /^https?:\/\//i.test(launchUrl)) {
        return launchUrl;
    }
    if (!base) {
        return undefined;
    }
    return launchUrl ? `${base.replace(/\/+$/, '')}/${launchUrl.replace(/^\/+/, '')}` : base;
}

export interface BlazorLaunch {
    readonly name: string;
    readonly kind: BlazorKind;
    /** The project folder as launch.json spells it (`${workspaceFolder}/...`) */
    readonly cwd: string;
    /** The project folder on disk, where its launchSettings.json is */
    readonly projectDir: string;
    /** The server's assembly (hosted) */
    readonly program: string;
    /**
     * The WebAssembly project as launch.json spells it: the app itself, or the client a hosted server serves. The C# extension takes
     * its framework and assets from it; without it, it took the first WebAssembly project of the workspace (the client of another app
     * in the same solution, not built: "program ... WebApp.Client.dll does not exist", 2026-12-17)
     */
    readonly projectPath?: string;
    readonly profile: LaunchProfile | undefined;
    readonly console: string;
    readonly preLaunchTask?: string;
}

/**
 * How long VS Code's JavaScript debugger waits for the browser's DevTools port (`timeout`; the C# extension passes 30 s when there is
 * none). A browser started cold with the debugger's own new profile, while the app builds and starts, can take longer: Edge took 31 s on
 * GitHub's Ubuntu runner, and F5 ended with "Could not connect to debug target ... Could not find any debuggable target" (run 52580225804)
 */
export const BROWSER_START_TIMEOUT_MS = 60000;

/**
 * F5 on a Blazor WebAssembly app, as Visual Studio does it: the C# extension's `blazorwasm` configuration starts the app, a browser
 * through VS Code's JavaScript debugger, and the debugger of the .NET code in the browser, so breakpoints in the client's .razor and
 * .cs files hit (checked 2026-12-17 with both C# extensions and Brave; src/test/e2e/probe-blazor-wasm.mjs).
 * - standalone: the extension runs `dotnet run` in `cwd` (the development server); `dotNetConfig.args` picks the launch profile
 * - hosted (the server of a Blazor Web App): the extension runs the server's `program` under the .NET debugger with `env`; the
 *   profile's URLs, environment and arguments go in here, as the server is started as a dll (no launchSettings.json)
 * `url` is the profile's page (the C# extension would take the first profile's). Edge and Chrome the C# extension starts by itself
 * (`browser`); another Chromium-based browser goes to the JavaScript debugger as `runtimeExecutable`. `launchSettingsProfile` names
 * the profile for the rest of this extension (the status bar, the profile pick); the C# extension passes it on to the browser's
 * configuration, which ignores it. The preLaunchTask goes into `dotNetConfig`, also for a standalone app that `dotnet run` would
 * build: VS Code runs the task of the configuration the provider returns (the server's), and before that, while it resolves the
 * entry, Microsoft's C# extension starts the debugger of the browser's code with `dotNetConfig` too, which needs the app's built dll
 * ("program ... WasmApp.dll does not exist" in a fresh checkout, 2026-12-17): with the task it builds first.
 */
export function blazorDebugConfiguration(launch: BlazorLaunch, browser: ChromiumBrowser) {
    const { name, kind, cwd, projectDir, program, projectPath, profile, console, preLaunchTask } = launch;
    const url = profileUrl(profile);
    const settings = profile && kind === 'hosted' ? launchProfileSettings({ cwd: projectDir, launchSettingsProfile: profile.name }) : undefined;
    return {
        name,
        type: BLAZOR_DEBUG_TYPE,
        request: 'launch',
        ...(kind === 'hosted' && { hosted: true, program }),
        cwd,
        ...(projectPath && { projectPath }),
        ...(url && { url }),
        browser: browser.kind === 'edge' ? 'edge' : 'chrome',
        ...(browser.kind === 'other' && { browserConfig: { runtimeExecutable: browser.path } }),
        timeout: BROWSER_START_TIMEOUT_MS,
        ...(profile && { launchSettingsProfile: profile.name }),
        ...(settings && Object.keys(settings.env).length > 0 && { env: settings.env }),
        dotNetConfig: kind === 'hosted'
            ? { console, ...(settings && settings.args.length > 0 && { args: settings.args }), ...(preLaunchTask && { preLaunchTask }) }
            : { args: ['run', ...(profile ? ['--launch-profile', profile.name] : [])], ...(preLaunchTask && { preLaunchTask }) },
    };
}

/** The WebAssembly client a hosted server serves: the first project it references that has the Blazor WebAssembly SDK */
export function hostedClientProject(serverProjectPath: string, read: (file: string) => string = file => fs.readFileSync(file, 'utf8')): string | undefined {
    let xml: string;
    try {
        xml = read(serverProjectPath);
    } catch {
        return undefined;
    }
    const references = [...xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<ProjectReference\b[^>]*\bInclude\s*=\s*["']([^"']+)["']/gi)]
        .map(match => path.resolve(path.dirname(serverProjectPath), match[1].replace(/[\\/]/g, path.sep)));
    return references.find(reference => {
        try {
            const kind = blazorWebAssemblyKind(read(reference));
            return kind === 'client' || kind === 'standalone';
        } catch {
            return false;
        }
    });
}

/** The C# files of a project folder, without bin and obj */
function projectSources(dir: string): string[] {
    const found: string[] = [];
    const walk = (folder: string, depth: number) => {
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(folder, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(folder, entry.name);
            if (entry.isDirectory() && depth < 6 && !/^(bin|obj|node_modules|\..*)$/i.test(entry.name)) {
                walk(full, depth + 1);
            } else if (entry.isFile() && entry.name.endsWith('.cs')) {
                found.push(full);
            }
        }
    };
    walk(dir, 0);
    return found;
}

/**
 * Whether the app has the WebAssembly debugging proxy (`/_framework/debug/ws-proxy`) that the Open VSX C# extension's way of debugging
 * the browser's code goes through (its debugger cannot use vsdbg's WebAssembly bridge). A standalone app has it from its development
 * server, the `Microsoft.AspNetCore.Components.WebAssembly.DevServer` package; .NET 11's template serves the app with
 * `Microsoft.AspNetCore.Components.Gateway` instead, which has none. A Blazor Web App's server has it from `app.UseWebAssemblyDebugging()`,
 * which .NET 11's template no longer calls (obsolete there, ASPDEPR011). Microsoft's C# extension needs neither (#78).
 */
export function hasWasmDebuggingProxy(
    kind: BlazorKind,
    projectPath: string,
    { read = (file: string) => fs.readFileSync(file, 'utf8'), sources = projectSources }: { read?: (file: string) => string; sources?: (dir: string) => string[] } = {}
): boolean {
    if (kind === 'standalone') {
        try {
            return /<PackageReference\b[^>]*\bInclude\s*=\s*["']Microsoft\.AspNetCore\.Components\.WebAssembly\.DevServer["']/i.test(read(projectPath).replace(/<!--[\s\S]*?-->/g, ''));
        } catch {
            return false;
        }
    }
    return sources(path.dirname(projectPath)).some(file => {
        try {
            return /^(?!\s*\/\/).*\bUseWebAssemblyDebugging\s*\(/m.test(read(file));
        } catch {
            return false;
        }
    });
}

/**
 * A standalone WebAssembly app started without the browser debugger (Ctrl+F5, Start Without Debugging, no Chromium-based browser):
 * its development server through `dotnet run` (the app's dll does not serve itself), built before by the preLaunchTask
 */
export function standaloneRunSettings(profile: LaunchProfile | undefined) {
    return { program: 'dotnet', args: ['run', '--no-build', ...(profile ? ['--launch-profile', profile.name] : [])] };
}

/**
 * The Open VSX C# extension has no Microsoft debugger (vsdbg), which its default way of debugging WebAssembly on .NET 9 and later
 * needs (`csharp.wasm.debug.useVSDbg`, on by default): the app never started and the browser stayed on about:blank (muhammad-sammy.csharp
 * 11.10.5, 2026-12-17). With the setting off it takes the debugging proxy of the app's development server, where breakpoints hit.
 * Turned off in the workspace when nobody has set it.
 */
export async function ensureWasmDebuggingWithoutVsdbg(): Promise<void> {
    const setting = vscode.workspace.getConfiguration('csharp').inspect<boolean>('wasm.debug.useVSDbg');
    if (setting?.workspaceValue !== undefined || setting?.workspaceFolderValue !== undefined || setting?.globalValue !== undefined) {
        return;
    }
    log.info('Turning off csharp.wasm.debug.useVSDbg in the workspace: the Open VSX C# extension has no vsdbg');
    await vscode.workspace.getConfiguration('csharp').update('wasm.debug.useVSDbg', false, vscode.ConfigurationTarget.Workspace);
}
