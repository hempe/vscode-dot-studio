import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { OwnedKeys, parseJsonc, removeArrayItems, upsertArrayItem } from '../../../core/jsonc';
import { platformProperty } from '../../build/configurationManager/configurationManager';
import { EMIT_GENERATED_FILES } from '../../diagnostics/analyzers';
import { BUILD_ENV } from '../../build/buildEnvironment';
import { buildOptionArgs } from '../../build/buildOptions';
import { Settings } from '../../shared/settings';
import { solutionWorkspaceFolder } from '../../solution/workspaceFolders';
import { t } from '../../../core/i18n';
import { STARTUP_PREBUILD_NO_DEBUG } from './x64Debug';

const log = logger('launchFiles');

/*
 * The properties of the entries the extension generates in launch.json and tasks.json. A rewrite (Set as Startup
 * Project, a framework or launch profile choice, a setting) replaces these as a whole and removes the ones the new
 * entry does not have; every other property is the user's (justMyCode, symbolOptions, requireExactSource, logging,
 * sourceFileMap, dependsOn, ...) and is kept as it is, comments included, as Visual Studio keeps its debugging options.
 */

/** The "Startup" configuration (and a startup profile's project configurations, see PROFILE_CONFIGURATION_KEYS) */
const STARTUP_CONFIGURATION_KEYS = [
    'name', 'type', 'request', 'program', 'args', 'launchSettingsProfile', 'cwd', 'console', 'stopAtEntry', 'preLaunchTask', 'serverReadyAction', 'checkForDevCert',
    // blazorwasm (Blazor WebAssembly) and aspire (an AppHost through Microsoft's Aspire extension) write these: owned, so a switch to
    // another startup project or debug type does not leave them behind as if the user had added them
    'url', 'projectPath', 'hosted', 'browser', 'browserConfig', 'dotNetConfig', 'launchProfile', 'dashboardBrowser',
];

/** Debug types whose `env` the extension writes (from the launch profile); with the others it is the user's */
const ENV_OWNED_TYPES = ['mono', 'blazorwasm'];

/**
 * A coreclr launch of an Executable launch profile: its program is the profile's executable (an absolute path or a name on PATH), not the
 * project's `.dll` (launchConfiguration.ts, executableLaunch)
 */
export function isExecutableLaunch(config: Record<string, unknown>): boolean {
    return config.type === 'coreclr' && typeof config.program === 'string' && !/\.dll$/i.test(config.program);
}

/**
 * The owned keys of a generated launch configuration `config`, replacing `existing`. `env` is the launch profile's
 * environment only for the mono and blazorwasm debug types and for an Executable profile's launch (coreclr reads it from
 * launchSettings.json for Project profiles), so it is the user's otherwise; it is ours also when it replaces an Executable profile's launch.
 */
export function launchConfigurationKeys(config: Record<string, unknown>, profileEntry = false): (existing: Record<string, unknown>) => readonly string[] {
    const type = config.type;
    return existing => [
        ...STARTUP_CONFIGURATION_KEYS,
        ...(ENV_OWNED_TYPES.includes(type as string) || ENV_OWNED_TYPES.includes(existing.type as string) || isExecutableLaunch(config) || isExecutableLaunch(existing) ? ['env'] : []),
        ...(profileEntry ? ['noDebug', 'presentation'] : []),
    ];
}

/** The "Startup" compound of a startup profile */
export const STARTUP_COMPOUND_KEYS = ['name', 'configurations', 'preLaunchTask', 'stopAll', 'presentation'];

/** The "StartupPreBuild" task */
const STARTUP_TASK_KEYS = ['label', 'command', 'type', 'args', 'options', 'presentation', 'problemMatcher'];

/** Whether launch.json exists and cannot be parsed (VS Code reads it tolerantly, we do not edit it then) */
export function launchJsonHasSyntaxErrors(launchJsonPath: string): boolean {
    return fs.existsSync(launchJsonPath) && parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).errors.length > 0;
}

/** Whether launch.json starts a multi-project profile (the "Startup" compound) */
export function hasStartupProfileConfiguration(): boolean {
    const workspacePath = solutionWorkspaceFolder()?.uri.fsPath;
    return !!workspacePath && !!readStartupCompound(path.join(workspacePath, '.vscode', 'launch.json'));
}

/** Removes the "Startup" compound and the configurations it lists; a launch.json without it is left alone */
export function removeStartupProfileConfiguration(launchJsonPath = path.join(solutionWorkspaceFolder()?.uri.fsPath ?? '', '.vscode', 'launch.json')): void {
    if (!readStartupCompound(launchJsonPath)) {
        return;
    }
    const original = fs.readFileSync(launchJsonPath, 'utf8');
    const names = compoundConfigurationNames(parseJsonc(original).value);
    // Only the configurations we wrote (hidden entries of the compound): a user's own "Startup" compound lists the
    // user's own configurations, which stay
    const text = removeArrayItems(
        removeArrayItems(original, 'compounds', (item: any) => item?.name === 'Startup'),
        'configurations', (config: any) => names.includes(config?.name) && config?.presentation?.hidden === true);
    log.info(`Removing the startup profile from ${launchJsonPath}`);
    fs.writeFileSync(launchJsonPath, text, 'utf8');
}

/** The configuration names the "Startup" compound of a parsed launch.json lists */
export function compoundConfigurationNames(launchJson: any): string[] {
    const compound = Array.isArray(launchJson?.compounds) ? launchJson.compounds.find((item: any) => item?.name === 'Startup') : undefined;
    return Array.isArray(compound?.configurations)
        ? compound.configurations.map((item: any) => typeof item === 'string' ? item : item?.name).filter((name: unknown) => typeof name === 'string')
        : [];
}

/** The "Startup" compound of launch.json, if any (undefined too when the file has syntax errors) */
export function readStartupCompound(launchJsonPath: string): any {
    if (!fs.existsSync(launchJsonPath)) {
        return undefined;
    }
    const { value, errors } = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8'));
    return errors.length > 0 || !Array.isArray(value?.compounds)
        ? undefined
        : value.compounds.find((item: any) => item?.name === 'Startup');
}

/**
 * Updates tasks.json with the StartupPreBuild task. `properties` go into it only (the F5 build of a .NET Framework app built for x64,
 * see x64Debug.ts); with them a second task, STARTUP_PREBUILD_NO_DEBUG, builds as before for Ctrl+F5, without them that task goes.
 */
export async function updateTasksJson(tasksJsonPath: string, projectPath: string, configuration: string, framework?: string | undefined, platform?: string,
    properties: readonly string[] = []): Promise<void> {
    try {
        const args = [
            'build',
            projectPath,
            ...(framework ? ['--framework', framework] : []),
            '--configuration', configuration,
            ...platformProperty(platform),
            '/property:GenerateFullPaths=true',
            '/consoleloggerparameters:NoSummary;ForceNoAlign',
            ...(Settings.emitGeneratedFiles() ? [EMIT_GENERATED_FILES] : []),
            ...buildOptionArgs(Settings.buildOptions()),
        ];
        const buildTask = (label: string, taskArgs: string[]) => ({
            label,
            command: 'dotnet',
            type: 'process',
            args: taskArgs,
            // One line per message for $msCompile, also on Windows (see BUILD_ENV)
            options: { env: BUILD_ENV },
            presentation: {
                reveal: 'silent'
            },
            problemMatcher: '$msCompile'
        });

        upsertJsoncArrayItem(
            tasksJsonPath,
            { version: '2.0.0', tasks: [] },
            'tasks',
            (task: any) => task?.label === 'StartupPreBuild',
            buildTask('StartupPreBuild', [...args, ...properties]),
            'last',
            STARTUP_TASK_KEYS
        );
        if (properties.length > 0) {
            upsertJsoncArrayItem(
                tasksJsonPath,
                { version: '2.0.0', tasks: [] },
                'tasks',
                (task: any) => task?.label === STARTUP_PREBUILD_NO_DEBUG,
                buildTask(STARTUP_PREBUILD_NO_DEBUG, args),
                'last',
                STARTUP_TASK_KEYS
            );
        } else if (fs.existsSync(tasksJsonPath)) {
            const text = fs.readFileSync(tasksJsonPath, 'utf8');
            if (parseJsonc(text).errors.length === 0) {
                const updated = removeArrayItems(text, 'tasks', (task: any) => task?.label === STARTUP_PREBUILD_NO_DEBUG);
                if (updated !== text) {
                    fs.writeFileSync(tasksJsonPath, updated, 'utf8');
                }
            }
        }
    } catch (error) {
        log.error('Error updating tasks.json:', error);
    }
}

/**
 * Writes `item` into the array `arrayKey` of a launch.json/tasks.json-style file, replacing the entry
 * matched by `isMatch`. Comments and all other content are kept; a file with syntax errors is left alone.
 * With `ownedKeys` only those properties of the entry are rewritten, the user's own ones stay (see upsertArrayItem).
 */
export function upsertJsoncArrayItem(
    filePath: string,
    emptyFile: Record<string, unknown>,
    arrayKey: string,
    isMatch: (item: any) => boolean,
    item: unknown,
    position: 'first' | 'last',
    ownedKeys?: OwnedKeys
): void {
    const fileName = path.basename(filePath);

    if (!fs.existsSync(filePath)) {
        log.info(`Creating ${filePath}`);
        fs.writeFileSync(filePath, JSON.stringify({ ...emptyFile, [arrayKey]: [item] }, null, 4) + '\n', 'utf8');
        return;
    }

    const text = fs.readFileSync(filePath, 'utf8');
    const { errors } = parseJsonc(text);
    if (errors.length > 0) {
        log.error(`Not updating ${filePath}, it has syntax errors:`, errors);
        vscode.window.showWarningMessage(t('.vscode/{0} has syntax errors and was not updated. Fix them and select the startup project again.', fileName));
        return;
    }

    const updated = upsertArrayItem(text, arrayKey, isMatch, item, position, ownedKeys);
    if (updated === text) {
        log.info(`${fileName} already up to date`);
        return;
    }

    log.info(`Writing ${filePath}`);
    fs.writeFileSync(filePath, updated, 'utf8');
}

/** The "Startup" configuration currently in launch.json, if any */
export function readStartupConfig(launchJsonPath: string): any {
    if (!fs.existsSync(launchJsonPath)) {
        return undefined;
    }
    const { value } = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8'));
    return value?.configurations?.find((config: any) => config?.name === 'Startup');
}
