import * as path from 'path';
import { parseJsonc } from '../../../core/jsonc';

/**
 * The debug types of a "Startup" configuration the extension writes: coreclr, clr (.NET Framework on Windows), mono,
 * blazorwasm (BLAZOR_DEBUG_TYPE), dotnet-run (RUN_DEBUG_TYPE, run without the debugger) and aspire (Microsoft's Aspire extension).
 * Literals here so that this module stays free of vscode; a test keeps them in step with the constants.
 */
export const STARTUP_DEBUG_TYPES: readonly string[] = ['coreclr', 'clr', 'mono', 'blazorwasm', 'dotnet-run', 'aspire'];

export interface StartupBuild {
    projectPath: string;
    framework?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The first item of `array` (when it is one) whose `key` is `name` */
function findNamed(array: unknown, key: string, name: string): Record<string, unknown> | undefined {
    return Array.isArray(array) ? array.find((item): item is Record<string, unknown> => isObject(item) && item[key] === name) : undefined;
}

/**
 * Project and framework of the "StartupPreBuild" task in tasks.json (`dotnet build <project> --framework <tfm> ...`), as long as
 * launch.json still has a "Startup" configuration of one of our debug types. The program path can't tell, MSBuild decides where
 * the output goes. `launchText`/`tasksText` undefined: the file does not exist. A relative project path is resolved against
 * `workspacePath`.
 */
export function parseStartupBuild(launchText: string | undefined, tasksText: string | undefined, workspacePath: string): StartupBuild | undefined {
    if (launchText === undefined || tasksText === undefined) {
        return undefined;
    }
    const launch: unknown = parseJsonc(launchText).value;
    const startupConfig = findNamed(isObject(launch) ? launch.configurations : undefined, 'name', 'Startup');
    if (!startupConfig || typeof startupConfig.type !== 'string' || !STARTUP_DEBUG_TYPES.includes(startupConfig.type)) {
        return undefined;
    }

    const tasks: unknown = parseJsonc(tasksText).value;
    const args = findNamed(isObject(tasks) ? tasks.tasks : undefined, 'label', 'StartupPreBuild')?.args;
    if (!Array.isArray(args) || args[0] !== 'build' || typeof args[1] !== 'string') {
        return undefined;
    }

    const frameworkIndex = args.indexOf('--framework');
    const framework: unknown = frameworkIndex > 0 ? args[frameworkIndex + 1] : undefined;
    return {
        projectPath: path.resolve(workspacePath, args[1]),
        framework: typeof framework === 'string' ? framework : undefined,
    };
}

/** The launch profile a launch configuration names: `launchSettingsProfile` (C# debugger), `launchProfile` (Aspire extension) */
export function configurationProfileName(config: unknown): string | undefined {
    if (!isObject(config)) {
        return undefined;
    }
    const name = config.type === 'aspire' ? config.launchProfile : config.launchSettingsProfile;
    return typeof name === 'string' ? name : undefined;
}

/** What F5 starts, as launch.json and tasks.json say it: the one startup state the features read (`StartupState`) */
export interface StartupSnapshot {
    /** The startup project (absolute); null without one */
    readonly projectPath: string | null;
    /** The framework of the StartupPreBuild task; null when it names none */
    readonly framework: string | null;
    /** The launch profile of the "Startup" configuration, if it names one */
    readonly launchProfile: string | undefined;
    /** launch.json has the "Startup" compound of a multi-project startup profile */
    readonly profileCompound: boolean;
}

export const NO_STARTUP: StartupSnapshot = { projectPath: null, framework: null, launchProfile: undefined, profileCompound: false };

/**
 * The startup state in the two files' texts (undefined: the file does not exist): project and framework as `parseStartupBuild`
 * reads them, the "Startup" configuration's launch profile (also when launch.json has syntax errors: VS Code reads it tolerantly)
 * and whether launch.json has the "Startup" compound (not with syntax errors: the extension does not edit the file then)
 */
export function parseStartupState(launchText: string | undefined, tasksText: string | undefined, workspacePath: string): StartupSnapshot {
    if (launchText === undefined) {
        return NO_STARTUP;
    }
    const build = parseStartupBuild(launchText, tasksText, workspacePath);
    const { value, errors } = parseJsonc(launchText);
    const launch: unknown = value;
    return {
        projectPath: build?.projectPath ?? null,
        framework: build?.framework ?? null,
        launchProfile: configurationProfileName(findNamed(isObject(launch) ? launch.configurations : undefined, 'name', 'Startup')),
        profileCompound: errors.length === 0 && isObject(launch) && !!findNamed(launch.compounds, 'name', 'Startup'),
    };
}

/** Whether two snapshots say the same */
export function sameStartup(a: StartupSnapshot, b: StartupSnapshot): boolean {
    return a.projectPath === b.projectPath && a.framework === b.framework && a.launchProfile === b.launchProfile && a.profileCompound === b.profileCompound;
}
