import * as fs from 'fs';
import * as path from 'path';
import { SolutionFileParser } from '../../parsers/solutionFileParser';
import { SolutionFile } from '../../types/solution';
import { Solution, StartupReader } from '../../core/Solution';
import { logger } from '../../core/logger';
import { SolutionSession } from './solutionSession';

export { SolutionSession } from './solutionSession';

const log = logger('SolutionService');

/**
 * The active solution, for the code that needs it: a static front of `SolutionService.current` (the state lives in that
 * instance, see `SolutionSession`), and the solution helpers that need no state
 */
export class SolutionService {
    /** The session every caller of the static methods uses; a test can put a fresh one here */
    static current = new SolutionSession();

    /** Set at activation, before a solution opens */
    static setStartupReader(reader: StartupReader): void {
        SolutionService.current.setStartupReader(reader);
    }

    /** Set at activation */
    static setTemporaryRoot(root: string): void {
        SolutionService.current.setTemporaryRoot(root);
    }

    /** See `SolutionSession.openTemporary` */
    static openTemporary(key: string, name: string, projects: readonly string[]): Promise<Solution | null> {
        return SolutionService.current.openTemporary(key, name, projects);
    }

    /** Save Solution As... on a temporary solution (without a change): writes it, then the Solution moves there */
    static saveTemporaryAs(solution: Solution): Promise<void> {
        return SolutionService.current.saveTemporaryAs(solution);
    }

    /** See `SolutionSession.discoverAndInitializeSolution` */
    static discoverAndInitializeSolution(): Promise<Solution | null> {
        return SolutionService.current.discoverAndInitializeSolution();
    }

    /** See `SolutionSession.openSolution` */
    static openSolution(requested: string, options: { temporary?: boolean } = {}): Promise<Solution | null> {
        return SolutionService.current.openSolution(requested, options);
    }

    /** The file of the solution that closed because it was deleted, while no other solution is open */
    static get closedSolutionPath(): string | undefined {
        return SolutionService.current.closedSolutionPath;
    }

    /** See `SolutionSession.reopenIfReappeared` */
    static reopenIfReappeared(filePath: string): Promise<Solution | null> | undefined {
        return SolutionService.current.reopenIfReappeared(filePath);
    }

    /** See `SolutionSession.switching` */
    static get switching(): boolean {
        return SolutionService.current.switching;
    }

    /** Called whenever a solution is opened or closed */
    static onDidChangeActiveSolution(listener: () => void): { dispose(): void } {
        return SolutionService.current.onDidChangeActiveSolution(listener);
    }

    /** The active solution, if one is open */
    static getActiveSolution(): Solution | undefined {
        return SolutionService.current.getActiveSolution();
    }

    /** Disposes the active solution */
    static dispose(): void {
        SolutionService.current.dispose();
    }

    /**
     * Reads and parses a solution file with caching, including framework detection
     */
    static async parseSolutionFile(solutionPath: string): Promise<SolutionFile> {
        try {
            const solutionContent = await fs.promises.readFile(solutionPath, 'utf8');
            const solutionFile = await SolutionFileParser.parse(solutionContent, path.dirname(solutionPath));
            return solutionFile;
        } catch (error) {
            log.error('Error parsing solution file:', error);
            throw new Error(`Failed to parse solution file: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
    }

    /**
     * Get all target frameworks from projects in the solution
     */
    static getAllFrameworks(solutionFile: SolutionFile): string[] {
        const allFrameworks = new Set<string>();

        for (const project of solutionFile.projects) {
            if (SolutionFileParser.isDotNetProject(project) && project.targetFrameworks) {
                project.targetFrameworks.forEach(f => allFrameworks.add(f));
            }
        }

        return Array.from(allFrameworks).sort();
    }

    /**
     * Whether a framework is a current .NET (`net5.0` and later): listed before .NET Framework, .NET Standard and .NET Core 3.1 and
     * older, which the menu marks as legacy
     */
    static isFrameworkSupported(framework: string): boolean {
        return /^net([5-9]|\d{2,})\.\d+(-[a-z0-9.]+)?$/i.test(framework);
    }

    /**
     * Get user-friendly display name for framework with support status
     */
    static getFrameworkDisplayName(framework: string): string {
        const frameworkInfo: { [key: string]: { name: string, status?: string } } = {
            // Current supported frameworks (as of 2024/2025/2026)
            'net8.0': { name: '.NET 8.0 (LTS)', status: '✅ Supported until November 2026' },
            'net9.0': { name: '.NET 9.0', status: '✅ Supported until November 2026' },
            'net10.0': { name: '.NET 10.0 (LTS)', status: '✅ Supported until November 2028' },

            // Out of support modern frameworks
            'net7.0': { name: '.NET 7.0', status: '⚠️ End of life May 2024' },
            'net6.0': { name: '.NET 6.0 (LTS)', status: '⚠️ End of life Nov 2024' },
            'net5.0': { name: '.NET 5.0', status: '❌ End of life May 2022' },

            // Legacy .NET Core (all out of support)
            'netcoreapp3.1': { name: '.NET Core 3.1 (LTS)', status: '❌ End of life Dec 2022' },
            'netcoreapp3.0': { name: '.NET Core 3.0', status: '❌ End of life Mar 2020' },
            'netcoreapp2.2': { name: '.NET Core 2.2', status: '❌ End of life Dec 2019' },
            'netcoreapp2.1': { name: '.NET Core 2.1 (LTS)', status: '❌ End of life Aug 2021' },
            'netcoreapp2.0': { name: '.NET Core 2.0', status: '❌ End of life Oct 2018' },
            'netcoreapp1.1': { name: '.NET Core 1.1', status: '❌ End of life Jun 2019' },
            'netcoreapp1.0': { name: '.NET Core 1.0', status: '❌ End of life Jun 2019' },

            // .NET Framework (still supported but legacy)
            'net4.8.1': { name: '.NET Framework 4.8.1', status: '🔶 Legacy - consider upgrading' },
            'net4.8': { name: '.NET Framework 4.8', status: '🔶 Legacy - consider upgrading' },
            'net4.7.2': { name: '.NET Framework 4.7.2', status: '🔶 Legacy - consider upgrading' },
            'net4.7.1': { name: '.NET Framework 4.7.1', status: '🔶 Legacy - consider upgrading' },
            'net4.7': { name: '.NET Framework 4.7', status: '🔶 Legacy - consider upgrading' },
            'net4.6.2': { name: '.NET Framework 4.6.2', status: '🔶 Legacy - consider upgrading' },
            'net4.6.1': { name: '.NET Framework 4.6.1', status: '🔶 Legacy - consider upgrading' },
            'net4.6': { name: '.NET Framework 4.6', status: '🔶 Legacy - consider upgrading' },
            'net4.5.2': { name: '.NET Framework 4.5.2', status: '❌ Out of support' },
            'net4.5.1': { name: '.NET Framework 4.5.1', status: '❌ Out of support' },
            'net4.5': { name: '.NET Framework 4.5', status: '❌ Out of support' },
            'net4.0': { name: '.NET Framework 4.0', status: '❌ Out of support' },
            'net3.5': { name: '.NET Framework 3.5', status: '❌ Out of support' },
            'net2.0': { name: '.NET Framework 2.0', status: '❌ Out of support' },

            // .NET Standard (current)
            'netstandard2.1': { name: '.NET Standard 2.1' },
            'netstandard2.0': { name: '.NET Standard 2.0' },
            'netstandard1.6': { name: '.NET Standard 1.6', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.5': { name: '.NET Standard 1.5', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.4': { name: '.NET Standard 1.4', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.3': { name: '.NET Standard 1.3', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.2': { name: '.NET Standard 1.2', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.1': { name: '.NET Standard 1.1', status: '🔶 Consider netstandard2.0+' },
            'netstandard1.0': { name: '.NET Standard 1.0', status: '🔶 Consider netstandard2.0+' }
        };

        const info = frameworkInfo[framework];
        if (info) {
            return info.status ? `${info.name} - ${info.status}` : info.name;
        }

        return framework;
    }

}