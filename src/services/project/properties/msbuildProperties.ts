import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { parseMsbuildJson } from '../../project/items/projectItems';
import { EVALUATED_TAGS } from './propertyCatalog';
import { BACKGROUND_MSBUILD_ARGS } from '../../build/buildOptions';

const execFileAsync = promisify(execFile);

/** A cold evaluation may restore first; longer than this and the page says MSBuild did not answer */
const TIMEOUT_MS = 30_000;

export interface QueryOptions {
    readonly tags?: readonly string[];
    readonly configuration?: string;
    /** Needed for a multi-targeted project, which MSBuild otherwise evaluates without a framework */
    readonly framework?: string;
}

export type RunDotnet = (args: readonly string[], cwd: string) => Promise<string>;

const runDotnet: RunDotnet = async (args, cwd) =>
    (await execFileAsync('dotnet', [...args], { cwd, timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true })).stdout;

export function propertyArgs(projectPath: string, options: QueryOptions): string[] {
    const tags = [...(options.tags ?? EVALUATED_TAGS)];
    if (tags.length === 1) {
        // With one -getProperty MSBuild prints the bare value, not JSON
        tags.push('MSBuildProjectName');
    }
    return [
        'msbuild', projectPath, '-nologo', `-getProperty:${tags.join(',')}`,
        ...(options.configuration ? [`-p:Configuration=${options.configuration}`] : []),
        ...(options.framework ? [`-p:TargetFramework=${options.framework}`] : []),
        ...BACKGROUND_MSBUILD_ARGS,
    ];
}

/** The evaluated values, or undefined when MSBuild could not answer (no SDK, an evaluation error, the timeout): never throws */
export async function queryProperties(projectPath: string, options: QueryOptions = {}, run: RunDotnet = runDotnet): Promise<Record<string, string> | undefined> {
    try {
        const properties = parseMsbuildJson(await run(propertyArgs(projectPath, options), path.dirname(projectPath)))?.Properties;
        return properties ? Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, String(value ?? '').trim()])) : undefined;
    } catch {
        return undefined;
    }
}
