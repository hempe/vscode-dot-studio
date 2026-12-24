import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../core/logger';
import { BACKGROUND_MSBUILD_ARGS } from '../build/buildOptions';

const execFileAsync = promisify(execFile);
const log = logger('ServiceReferences');

/** The properties of `dotnet msbuild -getProperty:A -getProperty:B` (JSON with several properties) */
export function parseProperties(stdout: string): Record<string, string> {
    const start = stdout.indexOf('{');
    try {
        return start >= 0 ? (JSON.parse(stdout.slice(start)).Properties ?? {}) : {};
    } catch {
        return {};
    }
}

async function properties(projectPath: string, extra: string[]): Promise<Record<string, string>> {
    const { stdout } = await execFileAsync('dotnet', [
        'msbuild', projectPath, '-nologo', '-getProperty:TargetDir', '-getProperty:TargetFramework', '-getProperty:TargetFrameworks', ...extra,
        ...BACKGROUND_MSBUILD_ARGS,
    ], { cwd: path.dirname(projectPath), timeout: 60000 });
    return parseProperties(stdout);
}

/**
 * The folder a Debug build of the project writes its assemblies to (its first target framework's): where the assemblies of
 * its project references are copied, which dotnet-svcutil reuses types from (it reads them from the build's deps.json)
 */
export async function projectOutputDir(projectPath: string): Promise<string> {
    const projectDir = path.dirname(projectPath);
    let framework = '';
    try {
        let props = await properties(projectPath, []);
        framework = props.TargetFramework || (props.TargetFrameworks ?? '').split(';')[0]?.trim() || '';
        if (!props.TargetDir && framework) {
            props = await properties(projectPath, [`-property:TargetFramework=${framework}`]);
        }
        if (props.TargetDir) {
            const dir = process.platform === 'win32' ? props.TargetDir : props.TargetDir.replace(/\\/g, '/');
            return path.resolve(projectDir, dir).replace(/[\\/]+$/, '');
        }
    } catch (error) {
        log.warn(`Could not read TargetDir of ${projectPath}:`, error);
    }
    // The SDK's default
    return path.join(projectDir, 'bin', 'Debug', framework);
}
