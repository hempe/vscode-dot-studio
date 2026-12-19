import * as os from 'os';
import * as path from 'path';
import { ProcessResult, runProcess, ToolScope } from '../tools/dotnetTools';

export type { ProcessResult };

/** dotnet-svcutil 8 targets .NET 9; roll forward so it runs on newer runtimes */
export const SVCUTIL_ENV = { DOTNET_ROLL_FORWARD: 'Major', DOTNET_SVCUTIL_TELEMETRY_OPTOUT: '1' };

/** Installed through the repository's tool manifest or globally (found and installed by `ensureTool`) */
export type SvcutilInstall = ToolScope;

function globalToolPath(): string {
    return path.join(os.homedir(), '.dotnet', 'tools', process.platform === 'win32' ? 'dotnet-svcutil.exe' : 'dotnet-svcutil');
}

export function svcutilCommand(install: SvcutilInstall, args: string[]): { file: string; args: string[] } {
    return install === 'local'
        ? { file: 'dotnet', args: ['tool', 'run', 'dotnet-svcutil', '--', ...args] }
        : { file: globalToolPath(), args };
}

export function runSvcutil(install: SvcutilInstall, args: string[], cwd: string): Promise<ProcessResult> {
    const command = svcutilCommand(install, args);
    return runProcess(command.file, command.args, cwd, SVCUTIL_ENV);
}
