import * as path from 'path';
import { logger } from '../../core/logger';
import { PackageInstallOptions, PackageOperationResult } from '../../types/nuget';
import { reportRejectedInOutput } from './feedAuth';
import { cliFailureReason, execDotnet } from './dotnetCli';
import { guardAssetsCaches } from './staleAssetsCache';
import { SolutionService } from '../solution/solutionService';
import { pathKey } from '../project/items/projectItems';

const log = logger('PackageOperationsService');

/** The command was ended by Cancel (`execDotnet`'s signal) */
const wasCancelled = (error: unknown) => !!(error as { cancelled?: boolean } | undefined)?.cancelled;

/**
 * The CLI could not open the project file because another process had it open (Windows: an MSBuild evaluation, our own
 * `dotnet list package` for the manager, the C# server); .NET's message in English, German and Chinese
 */
const FILE_BUSY = /being used by another process|von einem anderen Prozess verwendet|另一进程使用|另一個處理序使用/;
/** The projects a restore of `targetPath` restored: the project, or the open solution's projects */
const restoredProjects = (targetPath: string): string[] => {
    if (/\.(cs|vb|fs)proj$/i.test(targetPath)) {
        return [targetPath];
    }
    const solution = SolutionService.getActiveSolution();
    return solution && pathKey(path.normalize(solution.solutionPath)) === pathKey(path.normalize(targetPath))
        ? [...solution.projects.values()].map(project => project.projectPath)
        : [];
};

const fileWasBusy = (error: unknown) => {
    const { message = '', stdout = '', stderr = '' } = (error ?? {}) as { message?: string; stdout?: string; stderr?: string };
    return FILE_BUSY.test(`${message}\n${stdout}\n${stderr}`);
};

/**
 * NuGet package operations (install, uninstall, restore) with the dotnet CLI. A command that fails exits with an error
 * code, which `execDotnet` turns into a rejection: the output of a successful run is not searched for "error" (a folder
 * `error-pages`, a package named so).
 */
export class PackageOperationsService {

    /** The waits before `dotnet add` / `dotnet remove` runs again when the project file was busy (a test sets them to 0) */
    static busyRetryWaitsMs = [500, 1000, 2000, 3000];

    /** `execDotnet`, again after a wait while the project file is held by another process (Uninstall failed so on Windows) */
    private static async execWhileBusy(args: readonly string[], options: { timeout: number; signal?: AbortSignal }): Promise<void> {
        for (let attempt = 0; ; attempt++) {
            try {
                await execDotnet(args, options);
                return;
            } catch (error) {
                const waitMs = PackageOperationsService.busyRetryWaitsMs[attempt];
                if (waitMs === undefined || wasCancelled(error) || options.signal?.aborted || !fileWasBusy(error)) {
                    throw error;
                }
                log.info(`dotnet ${args[0]}: the project file is in use by another process, again in ${waitMs} ms`);
                await new Promise(resolve => setTimeout(resolve, waitMs));
            }
        }
    }

    /** Installs a NuGet package in a project */
    static async installPackage(options: PackageInstallOptions, signal?: AbortSignal): Promise<PackageOperationResult> {
        const args = ['add', options.projectPath, 'package', options.packageId,
            ...(options.version ? ['--version', options.version] : []),
            ...(options.source ? ['--source', options.source] : []),
            ...(options.prerelease ? ['--prerelease'] : []),
            ...(options.noRestore ? ['--no-restore'] : [])];
        try {
            log.info(`Installing package: dotnet ${args.join(' ')}`);
            await PackageOperationsService.execWhileBusy(args, { timeout: 120000, signal });
            log.info(`Successfully installed ${options.packageId} in ${path.basename(options.projectPath)}`);
            return {
                success: true,
                message: `Successfully installed ${options.packageId}${options.version ? ` version ${options.version}` : ''}`,
                packageId: options.packageId,
                version: options.version,
                projectPath: options.projectPath
            };
        } catch (error) {
            if (wasCancelled(error)) {
                log.info(`Install of ${options.packageId} in ${path.basename(options.projectPath)} cancelled`);
                return { success: false, cancelled: true, message: `Cancelled: ${options.packageId}`, packageId: options.packageId, projectPath: options.projectPath };
            }
            const errorMessage = cliFailureReason(error);
            // dotnet exits with an error for NU1301 (feed not reachable / unauthorized)
            void reportRejectedInOutput(`${error instanceof Error ? error.message : ''}\n${(error as { stdout?: string }).stdout ?? ''}\n${(error as { stderr?: string }).stderr ?? ''}`);
            log.warn(`Could not install ${options.packageId} in ${path.basename(options.projectPath)}: ${errorMessage}`);
            return {
                success: false,
                message: `Error installing ${options.packageId}: ${errorMessage}`,
                packageId: options.packageId,
                projectPath: options.projectPath
            };
        }
    }

    /** Removes a NuGet package from a project */
    static async uninstallPackage(projectPath: string, packageId: string, signal?: AbortSignal): Promise<PackageOperationResult> {
        const args = ['remove', projectPath, 'package', packageId];
        try {
            log.info(`Uninstalling package: dotnet ${args.join(' ')}`);
            await PackageOperationsService.execWhileBusy(args, { timeout: 60000, signal });
            log.info(`Successfully uninstalled ${packageId} from ${path.basename(projectPath)}`);
            return { success: true, message: `Successfully uninstalled ${packageId}`, packageId, projectPath };
        } catch (error) {
            if (wasCancelled(error)) {
                return { success: false, cancelled: true, message: `Cancelled: ${packageId}`, packageId, projectPath };
            }
            // The CLI's error lines (on stdout): the error's stack alone has only "Command failed: dotnet remove ..."
            const errorMessage = cliFailureReason(error);
            log.error(`Error uninstalling package ${packageId} from ${path.basename(projectPath)}: ${errorMessage}`, error);
            return { success: false, message: `Error uninstalling ${packageId}: ${errorMessage}`, packageId, projectPath };
        }
    }

    /** Restores the packages of a project or solution */
    static async restorePackages(targetPath: string, signal?: AbortSignal): Promise<PackageOperationResult> {
        const args = ['restore', targetPath];
        const started = Date.now();
        try {
            log.info(`Restoring packages: dotnet ${args.join(' ')}`);
            await execDotnet(args, { timeout: 180000, signal });
            // We wrote the project files before: the C# server's design-time build may have written an assets cache from the old packages
            const projects = restoredProjects(targetPath);
            if (projects.length > 0) {
                guardAssetsCaches(projects, started);
            }
            const targetName = path.basename(targetPath);
            log.info(`Successfully restored packages for ${targetName}`);
            return { success: true, message: `Successfully restored packages for ${targetName}`, projectPath: targetPath };
        } catch (error) {
            if (wasCancelled(error)) {
                log.info(`Restore of ${path.basename(targetPath)} cancelled`);
                return { success: false, cancelled: true, message: `Cancelled: restore of ${path.basename(targetPath)}`, projectPath: targetPath };
            }
            // NuGet's error line names the source that failed (NU1301); a restore stopped at its time limit says so
            const errorMessage = cliFailureReason(error);
            log.error(`Error restoring packages:`, error);
            return { success: false, message: `Error restoring packages: ${errorMessage}`, projectPath: targetPath };
        }
    }
}
