import { ensureMonoDebugging } from './monoDebug';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../core/logger';
import { parseJsonc, removeArrayItems, upsertArrayItem } from '../../core/jsonc';
import { activeProjectBuild } from '../build/activeBuild';
import { createDotnetTask, DOTNET_TASK_TYPE } from '../build/dotnetTaskProvider';
import { runTask } from '../build/runTask';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { BuildConfiguration } from '../build/buildConfiguration';
import { checkDevCertificateBeforeStart } from './devCert/devCertCheck';

import { compoundConfigurationNames, launchConfigurationKeys, launchJsonHasSyntaxErrors, STARTUP_COMPOUND_KEYS, readStartupCompound, readStartupConfig, removeStartupProfileConfiguration, updateTasksJson, upsertJsoncArrayItem } from './launch/launchFiles';
import { determineTargetFramework, extractTargetFrameworks, resolveTargetPath } from './launch/targetFramework';
import { X64_DEBUG_PROPERTIES, isX64DebugProgram, x64DebugTargetPath } from './launch/x64Debug';
import { windowsArchitecture } from './clrArchitecture';
import { Settings } from '../shared/settings';
import { LaunchProfile, readLaunchProfiles } from './launch/launchProfiles';
import { t } from '../../core/i18n';
import { blazorWebAssemblyKind } from '../../parsers/projectKind';
import { BLAZOR_DEBUG_TYPE, BlazorKind, ensureWasmDebuggingWithoutVsdbg, hasWasmDebuggingProxy, hostedClientProject } from './blazor/blazorLaunch';
import { findChromiumBrowser } from './blazor/chromiumBrowser';
import { debuggerIsNetcoredbg } from './run/runWithoutDebugger';
import { appHostLauncher, isAspireAppHostFile } from './aspire/aspireAppHost';
import { installedExtensions, showAppHostHints } from './aspire/aspireHints';
import { waitForLaunchConfiguration } from './launch/launchReload';
import { configurationProfileName, StartupBuild } from './launch/startupBuild';
import { readStartupFiles, startupState } from './startupState';
import { debugsBrowser, debugTypeFor, LaunchDecision, LaunchInputs, launchConfigurationFor } from './launch/launchConfiguration';
export type { LaunchProfile } from './launch/launchProfiles';

const log = logger('DebugConfigService');

/** A project of a multi-project startup profile, as the "Startup" compound starts it */
export interface ProfileProjectLaunch {
    projectPath: string;
    /** The name of its launch configuration, unique in launch.json */
    name: string;
    /** Visual Studio's "Start without debugging" */
    noDebug: boolean;
    /** The launch profile to use when the project has it, else its first one */
    launchProfile?: string;
    framework?: string;
}

/**
 * Writes the Startup configuration (launch.json and tasks.json) and starts projects. What the startup project is now is read
 * from `startupState` (services/debug/startupState.ts); every write here reads it back there.
 */
export class DebugConfigService {

<<<<<<< HEAD
=======
    // The files and the framework lookups live in launch/; these are what the rest of the code calls
    static readonly extractTargetFrameworks = extractTargetFrameworks;
    static readonly removeStartupProfileConfiguration = removeStartupProfileConfiguration;
    static readonly hasStartupProfileConfiguration = hasStartupProfileConfiguration;
    /**
     * The startup project: the project the "StartupPreBuild" task builds, as long as launch.json still
     * has the "Startup" configuration. The program path can't tell, MSBuild decides where the output goes.
     */
    static getStartupProject(): string | null {
        const startup = this.readStartupBuild();
        return startup ? startup.projectPath : null;
    }

    /** The target framework the startup project builds and runs */
    static getActiveFramework(): string | null {
        return this.readStartupBuild()?.framework ?? null;
    }

    /** The build F5 runs before the "Startup" configuration: project, framework, and the configuration and platform it builds (#134) */
    static startupBuild(): { projectPath: string; framework?: string; configuration: string; platform?: string } | undefined {
        const startup = this.readStartupBuild();
        return startup && { ...startup, ...activeProjectBuild(startup.projectPath) };
    }

>>>>>>> origin/1.8
    /**
     * Rewrites the "Startup" configuration of the current startup project, e.g. after the solution
     * configuration or its launchSettings.json changed. Writes nothing when everything is up to date.
     */
    static async refreshStartupConfiguration(): Promise<void> {
        // The startup project is read in turn with the writes: read before a Set as Startup Project still waiting for MSBuild
        // had written, it was the old one, and its write came after and put the old project back
        await this.serialized(async () => {
            // launch.json and tasks.json written from outside (a git checkout, another editor) while it waited for MSBuild: the refresh
            // starts again with what they name now, instead of writing the project it read back over them
            for (let attempt = 0; attempt < 3; attempt++) {
                const startup = this.readStartupBuild();
                if (!startup) {
                    return;
                }
                const unchanged = () => {
                    const now = this.readStartupBuild();
                    return now?.projectPath === startup.projectPath && now.framework === startup.framework;
                };
                if (await this.writeStartupConfiguration(startup.projectPath, startup.framework, false, undefined, unchanged) !== 'changed') {
                    return;
                }
                log.info('The startup project changed while the startup configuration was refreshed: refreshing it again');
            }
        });
    }

    /**
     * The target frameworks of a project changed (its file edited): when it is the startup project, the "Startup" configuration is
     * written again for `chosen` (the framework picked with Select Framework) if the project targets it, else for the newest. The
     * framework in the StartupPreBuild task is only what was resolved for the old list (a single `net48`, say) and is not kept
     * (GitHub issue #57).
     */
    static async startupFrameworksChanged(projectPath: string, chosen: string | undefined): Promise<void> {
        await this.serialized(async () => {
            const startup = this.readStartupBuild();
            if (!startup || path.resolve(startup.projectPath) !== path.resolve(projectPath)) {
                return;
            }
            const frameworks = await extractTargetFrameworks(startup.projectPath);
            const framework = chosen && frameworks.includes(chosen) ? chosen : undefined;
            log.info(`The target frameworks of the startup project changed (${frameworks.join(';')}): writing Startup for ${framework ?? 'the newest'}`);
            await this.writeStartupConfiguration(startup.projectPath, framework);
        });
    }

    /**
     * Project and framework of the "StartupPreBuild" task, read from disk now and not from `startupState`'s cache: the writes
     * compare it with what they read before waiting for MSBuild, and a file written from outside meanwhile is not seen yet by
     * the watcher
     */
    private static readStartupBuild(): StartupBuild | undefined {
        const workspacePath = solutionWorkspaceFolder()?.uri.fsPath;
        const startup = workspacePath ? readStartupFiles(workspacePath) : undefined;
        return startup?.projectPath ? { projectPath: startup.projectPath, framework: startup.framework ?? undefined } : undefined;
    }

    /**
     * Updates the workspace launch.json with the "Startup" configuration.
     * `askForProfile` (Set as Startup Project) lets the user pick the launch profile when the project has
     * several; otherwise `launchProfile` when given (coming back from a multi-project profile, a new Aspire AppHost), else
     * the profile already in the configuration. Cancelling the pick changes nothing.
     * Replaces a multi-project "Startup" compound. Resolves with whether the configuration was written.
     */
    static updateStartupConfiguration(startupProjectPath: string, framework?: string, askForProfile = false, launchProfile?: string): Promise<boolean> {
        return this.serialized(async () => await this.writeStartupConfiguration(startupProjectPath, framework, askForProfile, launchProfile) === true);
    }

    /**
     * Runs the writes of launch.json and tasks.json one after the other, in the order they were asked for: each one waits
     * for MSBuild between reading and writing, and the slower earlier request must not overwrite a later one
     */
    private static serialized<T>(write: () => Promise<T>): Promise<T> {
        // The startup state is read back after each write: what reads it next (the tree, the status bar, F5) sees the write
        // at once, not only after the watcher's delay
        const writeAndReload = async () => {
            try {
                return await write();
            } finally {
                startupState.reload();
            }
        };
        const run = this.writes.then(writeAndReload, writeAndReload);
        this.writes = run.then(() => undefined, () => undefined);
        return run;
    }

    private static writes: Promise<void> = Promise.resolve();

    /** `unchanged` (a refresh): whether the files still name what was read; 'changed' when they don't once MSBuild answered, nothing written */
    private static async writeStartupConfiguration(startupProjectPath: string, framework?: string, askForProfile = false, launchProfile?: string, unchanged?: () => boolean): Promise<boolean | 'changed'> {
        try {
            log.info(`updateStartupConfiguration called with project: ${startupProjectPath}, framework: ${framework}`);

            const workspaceFolder = solutionWorkspaceFolder();
            if (!workspaceFolder) {
                log.error('No workspace folder found');
                return false;
            }

            log.info(`Workspace folder: ${workspaceFolder.uri.fsPath}`);

            const workspacePath = workspaceFolder.uri.fsPath;
            const vscodeFolder = path.join(workspacePath, '.vscode');
            const launchJsonPath = path.join(vscodeFolder, 'launch.json');
            const tasksJsonPath = path.join(vscodeFolder, 'tasks.json');

            const absoluteProjectPath = path.isAbsolute(startupProjectPath)
                ? startupProjectPath
                : path.join(workspacePath, startupProjectPath);
            const profile = await this.pickLaunchProfile(path.dirname(absoluteProjectPath), launchJsonPath, askForProfile, launchProfile);
            if (profile === null) {
                log.info('Launch profile choice cancelled, startup configuration unchanged');
                return false;
            }

            // Ensure .vscode folder exists
            if (!fs.existsSync(vscodeFolder)) {
                fs.mkdirSync(vscodeFolder, { recursive: true });
            }


            const relativeProjectPath = path.relative(workspacePath, absoluteProjectPath);
            const { config: startupConfig, framework: selectedFramework, configuration, platform, blazor, buildProperties } =
                await this.launchConfiguration(absoluteProjectPath, workspacePath, framework, profile, 'Startup', 'StartupPreBuild', 'debug', true);
            if (blazor && !blazor.debugsBrowser) {
                this.warnNoBrowser(absoluteProjectPath, blazor.noProxy);
            }

            if (unchanged && !unchanged()) {
                return 'changed';
            }

            // A launch.json with syntax errors is not changed: switching only tasks.json would make F5 build one project and run another
            if (launchJsonHasSyntaxErrors(launchJsonPath)) {
                vscode.window.showWarningMessage(t('.vscode/launch.json has syntax errors and was not updated. Fix them and select the startup project again.'));
                return false;
            }

            // tasks.json first: it names the startup project, which is read back when launch.json changes
            await updateTasksJson(tasksJsonPath, relativeProjectPath, configuration, selectedFramework || undefined, platform, buildProperties);

            // A compound and a configuration with the same name make VS Code refuse to start
            removeStartupProfileConfiguration(launchJsonPath);

            // A new "Startup" goes first so VS Code selects it by default; an existing one is updated where it is
            upsertJsoncArrayItem(
                launchJsonPath,
                { version: '0.2.0', configurations: [] },
                'configurations',
                (config: any) => config?.name === 'Startup',
                startupConfig,
                'first',
                launchConfigurationKeys(startupConfig.type)
            );

            log.info(`Updated "Startup" configuration: project=${relativeProjectPath}, configuration=${configuration}, framework=${selectedFramework || 'auto'}`);

            // Set the "Startup" configuration as the active debug configuration
            await this.setActiveDebugConfiguration(workspaceFolder, 'Startup');
            // Set as Startup Project (it asks for the profile): an Aspire AppHost may need the Aspire CLI, or the Aspire extension to debug its services
            if (askForProfile && isAspireAppHostFile(absoluteProjectPath)) {
                showAppHostHints(absoluteProjectPath);
            }
            return true;
        } catch (error) {
            log.error('Error updating startup configuration:', error);
            return false;
        }
    }

    /**
     * Writes a multi-project startup profile as the "Startup" launch entry: one configuration per project (named
     * `<profile>: <project>`, `noDebug` for "Start without debugging") and a compound named "Startup" that lists them,
     * builds `buildTarget` (the solution) once through the "StartupPreBuild" task and has `stopAll`.
     *
     * Why a compound, and not sessions started one by one with `parentSession`: plain F5 is VS Code's own key and runs
     * the selected launch entry by name, so "Startup" keeps working for F5, the Run and Debug view and the title bar.
     * VS Code (checked in its 1.136 source) runs a compound's `preLaunchTask` once and starts nothing when it fails;
     * with `stopAll` it terminates every session of the compound as soon as one is terminated or disconnected by the
     * user (Stop, Shift+F5, the toolbar), while a program that exits on its own only ends its own session: Visual
     * Studio's behaviour. `startDebugging` with `noDebug` (Ctrl+F5) is passed on to every session of the compound, and
     * a `noDebug` in a configuration is kept, which gives mixed actions with plain F5. A parent session would not help:
     * stopping a parent does not stop its children, `lifecycleManagedByParent` only forwards a child's stop to its parent.
     * The single "Startup" configuration is removed (the names would clash); updateStartupConfiguration puts it back.
     *
     * The project configurations are `presentation.hidden` and the compound has `presentation.order`: F5 runs the entry
     * selected in Run and Debug, and VS Code selects the first visible one of its sorted list (entries with a
     * `presentation` before those without) when nothing valid is selected yet. Visible project configurations came
     * first, and F5 started one project without the compound's build. Hidden configurations still run in the compound.
     */
    static updateStartupProfileConfiguration(launches: readonly ProfileProjectLaunch[], buildTarget: string): Promise<void> {
        return this.serialized(() => this.writeStartupProfileConfiguration(launches, buildTarget));
    }

    private static async writeStartupProfileConfiguration(launches: readonly ProfileProjectLaunch[], buildTarget: string): Promise<void> {
        try {
            const workspaceFolder = solutionWorkspaceFolder();
            if (!workspaceFolder) {
                return;
            }
            const workspacePath = workspaceFolder.uri.fsPath;
            const vscodeFolder = path.join(workspacePath, '.vscode');
            const launchJsonPath = path.join(vscodeFolder, 'launch.json');

            const configs: Array<{ name: string; noDebug?: boolean; presentation: { hidden: boolean } }> = [];
            for (const launch of launches) {
                const profiles = readLaunchProfiles(path.dirname(launch.projectPath));
                const profile = profiles.find(candidate => candidate.name === launch.launchProfile) ?? profiles[0];
                const { config } = await this.launchConfiguration(launch.projectPath, workspacePath, launch.framework, profile, launch.name, undefined, launch.noDebug ? 'run' : 'debug');
                configs.push({ ...config, ...(launch.noDebug && { noDebug: true }), presentation: { hidden: true } });
            }

            if (!fs.existsSync(vscodeFolder)) {
                fs.mkdirSync(vscodeFolder, { recursive: true });
            }
            const original = fs.existsSync(launchJsonPath)
                ? fs.readFileSync(launchJsonPath, 'utf8')
                : JSON.stringify({ version: '0.2.0', configurations: [] }, null, 4) + '\n';
            const { value, errors } = parseJsonc(original);
            if (errors.length > 0) {
                log.error(`Not updating ${launchJsonPath}, it has syntax errors:`, errors);
                vscode.window.showWarningMessage(t('.vscode/launch.json has syntax errors and was not updated. Fix them and select the startup profile again.'));
                return;
            }

            // After the check: tasks.json names the build, and must not move on while launch.json stays
            const relativeTarget = path.relative(workspacePath, buildTarget);
            await updateTasksJson(path.join(vscodeFolder, 'tasks.json'), relativeTarget.startsWith('..') ? buildTarget : relativeTarget,
                BuildConfiguration.active, undefined, BuildConfiguration.activePlatform);
            const names = configs.map(config => config.name);
            const previous = compoundConfigurationNames(value);
            // A configuration named Startup clashes with the compound; the entries the previous compound listed go only when we wrote them (hidden)
            let text = removeArrayItems(original, 'configurations', (config: any) =>
                config?.name === 'Startup' || (previous.includes(config?.name) && !names.includes(config?.name) && config?.presentation?.hidden === true));
            // Inserted from the last, so new entries end up first and in the profile's order; a user's own properties stay
            for (const config of [...configs].reverse()) {
                text = upsertArrayItem(text, 'configurations', (item: any) => item?.name === config.name, config, 'first',
                    launchConfigurationKeys((config as { type?: unknown }).type, true));
            }
            text = upsertArrayItem(text, 'compounds', (item: any) => item?.name === 'Startup',
                { name: 'Startup', configurations: names, preLaunchTask: 'StartupPreBuild', stopAll: true, presentation: { order: 1 } }, 'first',
                STARTUP_COMPOUND_KEYS);
            if (text !== original) {
                log.info(`Writing the startup profile to ${launchJsonPath}: ${names.join(', ')}`);
                fs.writeFileSync(launchJsonPath, text, 'utf8');
            }
            // Done once VS Code has read the compound, so F5 right after the choice starts it (#105)
            await this.setActiveDebugConfiguration(workspaceFolder, 'Startup');
        } catch (error) {
            log.error('Error updating the startup profile configuration:', error);
        }
    }

    /**
<<<<<<< HEAD
     * The launch configuration of a project for the active solution configuration: gathers what decides it (`launchInputs`: MSBuild's
     * framework and output, the project files, the installed extensions, the browser, the debugger) and leaves the decision to
     * `launchConfigurationFor` (launch/launchConfiguration.ts), which reads nothing. Named after the project unless `name` is given.
=======
     * The launch configuration of a project for the active solution configuration: its output (from MSBuild),
     * framework and launch profile. With a launch profile the C# debugger applies its applicationUrl,
     * environmentVariables and commandLineArgs from launchSettings.json at launch time (Microsoft's itself; for netcoredbg, which
     * ignores `launchSettingsProfile`, RunWithoutDebuggerProvider puts them into the launch).
     * A Blazor WebAssembly app (standalone, or the server of a Blazor Web App) gets the C# extension's `blazorwasm` configuration,
     * which debugs its code in a Chromium-based browser too; `mode: 'run'` (Ctrl+F5, Start Without Debugging) and a machine without
     * such a browser get the plain one (the server only; a standalone app's development server through `dotnet run`).
     * Named after the project unless `name` is given. With `x64Debug`, F5 (`mode` debug) on x64 Windows builds and debugs a .NET Framework
     * app that the SDK builds for x86 by itself for x64 instead (#134, see x64Debug.ts): `program` is that build's and `buildProperties`
     * are the properties its build needs; Ctrl+F5 then starts the normal build (ClrStartupProvider).
>>>>>>> origin/1.8
     */
    private static async launchConfiguration(
        projectPath: string,
        workspacePath: string,
        framework: string | undefined,
        profile: LaunchProfile | undefined,
        name = path.basename(projectPath, path.extname(projectPath)),
        preLaunchTask?: string,
<<<<<<< HEAD
        mode: 'debug' | 'run' = 'debug'
    ): Promise<LaunchDecision> {
        const inputs = await this.launchInputs(projectPath, workspacePath, framework, profile, name, preLaunchTask, mode);
        const decision = launchConfigurationFor(inputs);
        if (decision.blazor?.debugsBrowser) {
            log.info(`${projectPath} is a Blazor WebAssembly app (${decision.blazor.kind}): debugging it with ${inputs.blazor?.browser?.name} (${inputs.blazor?.browser?.path})`);
        }
        if (decision.wasmWithoutVsdbg) {
            await ensureWasmDebuggingWithoutVsdbg();
        }
        return decision;
    }
=======
        mode: 'debug' | 'run' = 'debug',
        x64Debug = false
    ) {
        const projectDir = path.dirname(projectPath);
        const relativeProjectDir = path.relative(workspacePath, projectDir);
>>>>>>> origin/1.8

    /** What `launchConfigurationFor` decides on, looked up only as far as the decision needs it */
    private static async launchInputs(
        projectPath: string,
        workspacePath: string,
        framework: string | undefined,
        profile: LaunchProfile | undefined,
        name: string,
        preLaunchTask: string | undefined,
        mode: 'debug' | 'run'
    ): Promise<LaunchInputs> {
        const selectedFramework = await determineTargetFramework(projectPath, framework);
        log.info(`Selected framework for ${projectPath}: ${selectedFramework}`);
        const { configuration, platform } = activeProjectBuild(projectPath);
        const base = {
            projectPath, workspacePath, name, preLaunchTask, mode, profile, framework: selectedFramework, configuration, platform,
            os: process.platform, console: Settings.debugConsole(),
        };

        // An Aspire AppHost through Microsoft's Aspire extension: it builds and starts the AppHost with the Aspire CLI, and the C#
        // debugger attaches to every service the AppHost starts (a coreclr launch debugs the AppHost only)
        const isAppHost = isAspireAppHostFile(projectPath);
<<<<<<< HEAD
        const aspireLauncher = isAppHost && appHostLauncher(installedExtensions()) === 'aspire';
        if (aspireLauncher) {
            return { ...base, isAppHost, aspireLauncher };
        }
        const targetPath = await resolveTargetPath(projectPath, configuration, selectedFramework, platform);
        const debugType = debugTypeFor(selectedFramework, process.platform);
        if (debugType === 'mono') {
            log.info(`Using mono debugger for .NET Framework project on ${process.platform}`);
=======
        if (isAppHost && appHostLauncher(installedExtensions()) === 'aspire') {
            const config = aspireLaunchConfiguration({ name, program: this.workspacePathVariable(projectPath, workspacePath), profile, preLaunchTask });
            return { config, framework: selectedFramework, configuration, platform, buildProperties: [] as readonly string[] };
        }
        const isNetFramework = isNetFrameworkTarget(selectedFramework);
        const x64Program = x64Debug && mode === 'debug' && isNetFramework && process.platform === 'win32' && windowsArchitecture() === 'x64'
            ? await x64DebugTargetPath(projectPath, configuration, selectedFramework, platform)
            : undefined;
        const buildProperties = x64Program ? X64_DEBUG_PROPERTIES : [];
        const targetPath = x64Program ?? await resolveTargetPath(projectPath, configuration, selectedFramework, platform);
        const program = this.workspacePathVariable(targetPath, workspacePath);

        // Determine debug type based on framework and platform
        let debugType: string;
        if (isNetFramework) {
            if (process.platform === 'win32') {
                debugType = 'clr';
            } else {
                // On non-Windows platforms, use the dedicated mono debugger
                debugType = 'mono';
                log.info(`Using mono debugger for .NET Framework project on ${process.platform}`);
            }
        } else {
            debugType = 'coreclr';
>>>>>>> origin/1.8
        }
        const kind = debugType === 'coreclr' ? this.blazorKind(projectPath) : undefined;
        if (!kind) {
            return { ...base, isAppHost, aspireLauncher, targetPath };
        }
        const browser = mode === 'debug' ? findChromiumBrowser() : undefined;
        // The Open VSX C# extension debugs the browser's code only through the app's debugging proxy, which .NET 11's templates dropped (#78)
<<<<<<< HEAD
        const netcoredbg = !!browser && debuggerIsNetcoredbg();
        const hasProxy = netcoredbg ? hasWasmDebuggingProxy(kind, projectPath) : true;
        const blazor = { kind, browser, netcoredbg, hasProxy };
        const clientProject = kind === 'hosted' && debugsBrowser(blazor) ? hostedClientProject(projectPath) : undefined;
        return { ...base, isAppHost, aspireLauncher, targetPath, blazor: { ...blazor, clientProject } };
=======
        const netcoredbg = !!blazorKind && !!browser && debuggerIsNetcoredbg();
        const noProxy = netcoredbg && !hasWasmDebuggingProxy(blazorKind, projectPath);
        if (blazorKind && browser && !noProxy) {
            log.info(`${projectPath} is a Blazor WebAssembly app (${blazorKind}): debugging it with ${browser.name} (${browser.path})`);
            if (netcoredbg) {
                await ensureWasmDebuggingWithoutVsdbg();
            }
            const wasmProject = blazorKind === 'standalone' ? projectPath : hostedClientProject(projectPath);
            const config = blazorDebugConfiguration({
                name, kind: blazorKind, cwd, projectDir, program, projectPath: wasmProject && this.workspacePathVariable(wasmProject, workspacePath), profile, console: Settings.debugConsole(), preLaunchTask,
            }, browser);
            return { config, framework: selectedFramework, configuration, platform, blazor: { kind: blazorKind, debugsBrowser: true }, buildProperties };
        }

        // The mono debugger does not read launchSettings.json: its arguments and environment go into the configuration
        const profileSettings = debugType === 'mono'
            ? { args: splitArguments(profile?.commandLineArgs), ...(profile?.environmentVariables && { env: profile.environmentVariables }) }
            : profile ? { launchSettingsProfile: profile.name } : { args: [] };

        const config = {
            name,
            // A standalone app's development server runs without a debugger in our own adapter, which stops it: under the C# debugger Stop ended
            // `dotnet run` and left the server it started running (2026-12-17)
            type: blazorKind === 'standalone' ? RUN_DEBUG_TYPE : debugType,
            request: 'launch',
            program,
            ...profileSettings,
            // A standalone WebAssembly app's dll does not serve itself: its development server runs through `dotnet run`
            ...(blazorKind === 'standalone' && standaloneRunSettings(profile)),
            cwd,
            console: Settings.debugConsole(),
            ...(debugType !== 'mono' && { stopAtEntry: false }), // mono type doesn't support stopAtEntry
            ...(preLaunchTask && { preLaunchTask }),
            // An AppHost's first "Now listening on:" is its dashboard without the login token. With a serverReadyAction the C# extension
            // checks the HTTPS development certificate itself (on Windows and macOS) with a modal dialog that holds the start until it is
            // answered; our own notice (checkDevCertificateBeforeStart) does not block, so the C# extension's check is turned off
            ...(debugType !== 'mono' && profile?.launchBrowser && {
                serverReadyAction: isAppHost ? dashboardBrowserAction() : browserAction(profile.launchUrl),
                checkForDevCert: false,
            })
        };
        return { config, framework: selectedFramework, configuration, platform, blazor: blazorKind && { kind: blazorKind, debugsBrowser: false, noProxy }, buildProperties };
>>>>>>> origin/1.8
    }

    /** Whether the project is a Blazor WebAssembly app (standalone or hosted), from its project file; a hosted app's client is not */
    private static blazorKind(projectPath: string): BlazorKind | undefined {
        try {
            const kind = blazorWebAssemblyKind(fs.readFileSync(projectPath, 'utf8'));
            return kind === 'client' ? undefined : kind;
        } catch {
            return undefined;
        }
    }

    /** Projects already told that no browser was found, so a rewrite of their configuration does not say it again */
    private static readonly warnedNoBrowser = new Set<string>();

    /**
     * Without a Chromium-based browser, or with the Open VSX C# extension and an app without the debugging proxy (`noProxy`), F5 starts
     * the app without debugging its WebAssembly code: said once per project and session
     */
    private static warnNoBrowser(projectPath: string, noProxy = false): void {
        if (this.warnedNoBrowser.has(projectPath)) {
            return;
        }
        this.warnedNoBrowser.add(projectPath);
        if (noProxy) {
            void vscode.window.showWarningMessage(t('{0} has no debugging proxy for its WebAssembly code (the .NET 11 Blazor templates no longer add one), which the Open VSX C# extension\'s debugger needs. F5 starts {0} without debugging its WebAssembly code: breakpoints in the browser\'s code do not hit. Microsoft\'s C# extension (ms-dotnettools.csharp) debugs it without the proxy.',
                path.basename(projectPath, path.extname(projectPath))));
            return;
        }
        void vscode.window.showWarningMessage(t('No Chromium-based browser (Edge, Chrome, Chromium, Brave, Vivaldi or Opera) was found. F5 starts {0} without debugging its WebAssembly code: breakpoints in the browser\'s code do not hit.',
            path.basename(projectPath, path.extname(projectPath))));
    }

    /**
     * Visual Studio's "Debug > Start New Instance" / "Start Without Debugging" on a project: builds it and
     * starts it next to whatever already runs, without making it the startup project. The startup project
     * keeps its launch profile and framework; other projects use their first profile and newest framework.
     */
    static async startProject(projectPath: string, noDebug: boolean): Promise<void> {
        const workspaceFolder = solutionWorkspaceFolder();
        if (!workspaceFolder) {
            return;
        }
        const projectName = path.basename(projectPath, path.extname(projectPath));
        const profile = this.startLaunchProfile(projectPath);
        checkDevCertificateBeforeStart([profile]);

        // The configuration first: F5 may build a .NET Framework app for x64 (buildProperties, #134)
        const framework = this.getStartupProject() === projectPath ? this.getActiveFramework() ?? undefined : undefined;
        const { config, buildProperties } = await this.launchConfiguration(projectPath, workspaceFolder.uri.fsPath, framework, profile, undefined, undefined, noDebug ? 'run' : 'debug', true);

        const exitCode = await runTask(createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: projectPath, ...(buildProperties.length > 0 && { properties: buildProperties }) }));
        if (exitCode !== 0) {
            vscode.window.showErrorMessage(t('{0} was not started, its build failed. See the Problems panel.', projectName));
            return;
        }

<<<<<<< HEAD
        const framework = startupState.project() === projectPath ? startupState.framework() ?? undefined : undefined;
        const { config } = await this.launchConfiguration(projectPath, workspaceFolder.uri.fsPath, framework, profile, undefined, undefined, noDebug ? 'run' : 'debug');
=======
>>>>>>> origin/1.8
        if (config.type === 'mono' && !await ensureMonoDebugging()) {
            return;
        }
        await vscode.debug.startDebugging(workspaceFolder, config, { noDebug });
    }

    /**
     * The launch profile Start New Instance uses: on the startup project its chosen profile, else the first one;
     * undefined when the project has no profile `dotnet run` can use
     */
    static startLaunchProfile(projectPath: string): LaunchProfile | undefined {
        const profiles = readLaunchProfiles(path.dirname(projectPath));
        const startup = startupState.snapshot;
        const currentProfile = startup.projectPath === projectPath ? startup.launchProfile : undefined;
        return profiles.find(p => p.name === currentProfile) ?? profiles[0];
    }

    /** The framework Start New Instance runs: on the startup project its chosen one, else the newest; null when unknown */
    static startFramework(projectPath: string): Promise<string | null> {
        const preferred = startupState.project() === projectPath ? startupState.framework() ?? undefined : undefined;
        return determineTargetFramework(projectPath, preferred);
    }

    /**
     * Starts the startup project through its "Startup" configuration (F5 / Ctrl+F5), which builds it first,
     * or the startup profile through the "Startup" compound (see updateStartupProfileConfiguration)
     */
    static async startStartupProject(noDebug: boolean): Promise<void> {
        const workspaceFolder = solutionWorkspaceFolder();
        if (workspaceFolder && await this.startStartupProfile(workspaceFolder, noDebug)) {
            return;
        }
        if (!workspaceFolder || !startupState.project()) {
            vscode.window.showInformationMessage(t('There is no startup project. Right-click a project in the Solution Explorer and choose "Set as Startup Project".'));
            return;
        }
        const startupConfig = readStartupConfig(path.join(workspaceFolder.uri.fsPath, '.vscode', 'launch.json'));
        const startupType = startupConfig?.type;
        const startupProfiles = readLaunchProfiles(path.dirname(startupState.project()!));
        checkDevCertificateBeforeStart([startupProfiles.find(profile => profile.name === configurationProfileName(startupConfig))]);
        if (startupType === 'mono' && !await ensureMonoDebugging()) {
            return;
        }
        if (startupType === BLAZOR_DEBUG_TYPE && noDebug) {
            // Ctrl+F5 without the browser debugger: the app only, its browser opened through the profile's launchBrowser
            const profile = startupProfiles.find(candidate => candidate.name === startupConfig?.launchSettingsProfile);
            const { config } = await this.launchConfiguration(startupState.project()!, workspaceFolder.uri.fsPath, startupState.framework() ?? undefined,
                profile, 'Startup', 'StartupPreBuild', 'run');
            await vscode.debug.startDebugging(workspaceFolder, config, { noDebug });
            return;
        }
        await vscode.debug.startDebugging(workspaceFolder, 'Startup', { noDebug });
    }

    /** Starts the "Startup" compound when launch.json has one; false when it has none */
    private static async startStartupProfile(workspaceFolder: vscode.WorkspaceFolder, noDebug: boolean): Promise<boolean> {
        const launchJsonPath = path.join(workspaceFolder.uri.fsPath, '.vscode', 'launch.json');
        const compound = readStartupCompound(launchJsonPath);
        if (!compound) {
            return false;
        }
        const names = compoundConfigurationNames({ compounds: [compound] });
        if (names.length === 0) {
            vscode.window.showInformationMessage(t('The startup profile starts no project. Set the Action of a project to Start or Start Without Debugging.'));
            return true;
        }
        const { value } = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8'));
        const configs = (Array.isArray(value?.configurations) ? value.configurations : []).filter((config: any) => names.includes(config?.name));
        const types = configs.map((config: any) => config.type);
        checkDevCertificateBeforeStart(configs.map((config: any) => this.configurationLaunchProfile(config, workspaceFolder.uri.fsPath)));
        if (types.includes('mono') && !await ensureMonoDebugging()) {
            return true;
        }
        await vscode.debug.startDebugging(workspaceFolder, 'Startup', { noDebug });
        return true;
    }

    /**
     * The launch profile a launch configuration of ours names (`launchSettingsProfile` in the project folder `cwd`; an `aspire`
     * configuration: `launchProfile` of the project file `program`)
     */
    private static configurationLaunchProfile(config: any, workspacePath: string): LaunchProfile | undefined {
        const name = configurationProfileName(config);
        const folder = config?.type === 'aspire' && typeof config?.program === 'string' ? path.dirname(config.program) : config?.cwd;
        if (!name || typeof folder !== 'string') {
            return undefined;
        }
        const projectDir = path.resolve(folder.replace('${workspaceFolder}', workspacePath));
        return readLaunchProfiles(projectDir).find(profile => profile.name === name);
    }

    /**
     * Sets the active debug configuration in VS Code
     */
    private static projectFileTimer: ReturnType<typeof setTimeout> | undefined;

    /**
     * A project file changed on disk: when it is the startup project's and F5 debugs it with the clr debugger on x64 Windows, the
     * "Startup" configuration is written again (once the saves are over), as whether F5 builds it for x64 depends on the project:
     * NuGet packages with native files added, or a PlatformTarget or Prefer32Bit set (#134, launch/x64Debug.ts)
     */
    static startupProjectFileChanged(filePath: string): void {
        if (process.platform !== 'win32' || windowsArchitecture() !== 'x64' || hasStartupProfileConfiguration()) {
            return;
        }
        const startup = this.getStartupProject();
        const workspacePath = solutionWorkspaceFolder()?.uri.fsPath;
        if (!startup || !workspacePath || path.resolve(startup).toLowerCase() !== path.resolve(filePath).toLowerCase()
            || readStartupConfig(path.join(workspacePath, '.vscode', 'launch.json'))?.type !== 'clr') {
            return;
        }
        clearTimeout(this.projectFileTimer);
        this.projectFileTimer = setTimeout(() => {
            this.projectFileTimer = undefined;
            void this.refreshStartupConfiguration();
        }, 1000);
    }

    /**
     * F5 on the "Startup" configuration refused an x86 program (ClrArchitectureTrackerFactory): the SDK may have made the app x86
     * since the configuration was written (NuGet packages with native files added, #134). Writes the configuration again; when F5
     * now builds the app for x64, starts it again once VS Code has read the new launch.json and tasks.json, and resolves true.
     * The refused session was not the x64 build (the tracker asks only then): a Startup for x64 on disk was written after it started,
     * by the save of the project file right before F5 (startupProjectFileChanged), and is started too (Windows CI, run 51429330157).
     */
    static async retryStartupForX64(workspaceFolder: vscode.WorkspaceFolder): Promise<boolean> {
        const launchJsonPath = path.join(workspaceFolder.uri.fsPath, '.vscode', 'launch.json');
        const isX64 = (config: any) => config?.type === 'clr' && typeof config.program === 'string' && isX64DebugProgram(config.program);
        // Writes nothing when Startup is up to date; waits for a refresh of the save that is still running
        await this.refreshStartupConfiguration();
        if (!isX64(readStartupConfig(launchJsonPath))) {
            return false;
        }
        // VS Code reads both files again only a moment after they were written
        const read = () => {
            const configurations = vscode.workspace.getConfiguration('launch', workspaceFolder.uri).get<any[]>('configurations');
            const tasks = vscode.workspace.getConfiguration('tasks', workspaceFolder.uri).get<any[]>('tasks');
            return isX64(configurations?.find(config => config?.name === 'Startup'))
                && !!tasks?.find(task => task?.label === 'StartupPreBuild')?.args?.includes(X64_DEBUG_PROPERTIES[0]);
        };
        for (const end = Date.now() + 5000; !read();) {
            if (Date.now() > end) {
                log.warn('VS Code did not read the Startup configuration for x64 in time');
                return false;
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        log.info('The startup project is built for x86 by the SDK now: F5 builds and debugs it for x64');
        return vscode.debug.startDebugging(workspaceFolder, 'Startup');
    }

    private static async setActiveDebugConfiguration(workspaceFolder: vscode.WorkspaceFolder, configName: string): Promise<void> {
        // Since we place the "Startup" configuration first in the launch.json array, VS Code selects it as the default. It reads
        // launch.json again only a moment after the write: done once it has, so F5 right after Set as Startup Project starts it (#105)
        if (await waitForLaunchConfiguration(workspaceFolder, configName)) {
            log.debug(`VS Code has read "${configName}" from launch.json`);
        } else {
            log.warn(`VS Code did not show "${configName}" from launch.json in time`);
        }
    }

    /**
     * The launch profile for the "Startup" configuration: the user's pick when `ask` is set and the project
     * has several, else the profile already configured (if it still exists), else the first one.
     * `preferred` (given by the caller: a remembered single startup project, a new AppHost) wins over the configured profile.
     * Returns undefined without profiles and null when the user cancels the pick.
     */
    private static async pickLaunchProfile(projectDir: string, launchJsonPath: string, ask: boolean, preferred?: string): Promise<LaunchProfile | undefined | null> {
        const profiles = readLaunchProfiles(projectDir);
        if (profiles.length <= 1) {
            return profiles[0];
        }

        const current = preferred ?? configurationProfileName(readStartupConfig(launchJsonPath));
        if (ask) {
            const picked = await vscode.window.showQuickPick(
                profiles.map(profile => ({
                    label: profile.name,
                    description: profile.name === current ? t('{0} (current)', profile.applicationUrl ?? '').trim() : profile.applicationUrl,
                    profile,
                })),
                { placeHolder: t('Launch profile for {0}', path.basename(projectDir)), ignoreFocusOut: true }
            );
            return picked ? picked.profile : null;
        }

        return profiles.find(profile => profile.name === current) ?? profiles[0];
    }

    /** Asks for another launch profile of the startup project, keeping its framework */
    static async chooseLaunchProfile(projectPath: string): Promise<void> {
        await this.updateStartupConfiguration(projectPath, startupState.framework() ?? undefined, true);
    }

}
