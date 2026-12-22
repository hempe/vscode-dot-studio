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
