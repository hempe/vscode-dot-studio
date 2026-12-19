import * as fs from 'fs';
import * as path from 'path';
import { ProcessResult, run } from '../serviceReferences/svcutil';

/**
 * What Scaffolding needs from .NET tools: is the tool there (the repository's tool manifest or global), install it into the manifest.
 *
 * TEMPORARY: the shared local tool service of Manage .NET Tools (branch feature/manage-dotnet-tools) replaces `temporaryDotnetTools`
 * once merged; only `scaffoldDeps` in scaffoldWizard.ts creates it.
 */
export interface DotnetTools {
    /** The tool is in the tool manifest found from `cwd` upwards, or installed globally */
    isInstalled(packageId: string, cwd: string): Promise<boolean>;
    /** Installs into the repository's tool manifest (`.config/dotnet-tools.json`), created when missing */
    installLocal(packageId: string, repositoryDir: string): Promise<ProcessResult>;
}

/** Whether `dotnet tool list` output has the package (its first column) */
export function listsTool(output: string, packageId: string): boolean {
    const id = packageId.toLowerCase();
    return output.split(/\r?\n/).some(line => line.trim().split(/\s+/)[0]?.toLowerCase() === id);
}

type RunDotnet = (args: string[], cwd: string) => Promise<ProcessResult>;

const hasManifest = (dir: string) => fs.existsSync(path.join(dir, '.config', 'dotnet-tools.json')) || fs.existsSync(path.join(dir, 'dotnet-tools.json'));

/** The same commands the dotnet-svcutil offer runs (`dotnet tool list`, `dotnet new tool-manifest`, `dotnet tool install`) */
export function temporaryDotnetTools(dotnet: RunDotnet = (args, cwd) => run('dotnet', args, cwd), manifestExists: (dir: string) => boolean = hasManifest): DotnetTools {
    return {
        async isInstalled(packageId, cwd) {
            if (listsTool((await dotnet(['tool', 'list', '--local'], cwd)).output, packageId)) {
                return true;
            }
            return listsTool((await dotnet(['tool', 'list', '--global'], cwd)).output, packageId);
        },
        async installLocal(packageId, repositoryDir) {
            if (!manifestExists(repositoryDir)) {
                const created = await dotnet(['new', 'tool-manifest'], repositoryDir);
                if (created.code !== 0) {
                    return created;
                }
            }
            return dotnet(['tool', 'install', '--local', packageId], repositoryDir);
        },
    };
}
