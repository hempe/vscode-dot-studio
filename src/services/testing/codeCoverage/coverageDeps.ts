import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { spawn } from 'child_process';
import { privateTempDir } from '../../../core/privateTemp';
import { killProcessTree } from '../../../core/processTree';
import { t } from '../../../core/i18n';
import { SolutionService } from '../../solution/solutionService';
import { PackageBrowseService } from '../../nuget/packageBrowseService';
import { PackageOperationsService } from '../../nuget/packageOperationsService';
import type { TestProject } from '../testProjects';
import { CODE_COVERAGE_PACKAGE, codeCoverageVersionFor, solutionRunSettingsFile } from './coverageCollector';
import { CoverageSink, CoverageView } from './coverageView';

/** What Run with Coverage needs from the outside; replaced in tests */
export interface CoverageDeps {
    view(controller: vscode.TestController, profile: vscode.TestRunProfile): CoverageSink;
    /** The project's `project.assets.json`; undefined when it can't be read (not restored) */
    readAssets(project: TestProject): string | undefined;
    /** The run settings file next to the solution, for projects without RunSettingsFilePath */
    solutionRunSettings(): string | undefined;
    /** A new, empty folder for the results of one project's run */
    directory(): string;
    /** Runs `dotnet <args>` (VSTest projects: `dotnet test`); its exit code */
    dotnetTest(args: string[], cwd: string, output: (text: string) => void, signal?: AbortSignal): Promise<number | null>;
    /** The Cobertura files below the folder */
    findReports(directory: string): string[];
    readFile(file: string): string | undefined;
    removeDirectory(directory: string): void;
    /** Asks once whether to add Microsoft.Testing.Extensions.CodeCoverage to Microsoft.Testing.Platform projects that have no collector */
    offerCodeCoverage(projectNames: readonly string[]): Promise<'add' | 'without' | undefined>;
    /** Adds Microsoft.Testing.Extensions.CodeCoverage in the version that fits the project's platform; why not, or undefined when it was added */
    addCodeCoverage(projectPath: string, platformVersion: string | undefined): Promise<string | undefined>;
}

function findReports(directory: string): string[] {
    const found: string[] = [];
    const visit = (dir: string) => {
        let entries: fs.Dirent[] = [];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                visit(full);
            } else if (/cobertura.*\.xml$/i.test(entry.name)) {
                found.push(full);
            }
        }
    };
    visit(directory);
    return found;
}

export const defaultCoverageDeps: CoverageDeps = {
    view: (controller, profile) => new CoverageView(controller, profile),
    readAssets: project => {
        try {
            return fs.readFileSync(project.assetsFile ?? path.join(path.dirname(project.projectPath), 'obj', 'project.assets.json'), 'utf8');
        } catch {
            return undefined;
        }
    },
    solutionRunSettings: () => {
        const solution = SolutionService.getActiveSolution()?.solutionPath;
        if (!solution) {
            return undefined;
        }
        try {
            const dir = path.dirname(solution);
            return solutionRunSettingsFile(fs.readdirSync(dir).map(name => path.join(dir, name)));
        } catch {
            return undefined;
        }
    },
    directory: () => {
        const root = privateTempDir('coverage');
        // Folders of runs that ended without removing theirs (VS Code closed during a run)
        for (const name of fs.readdirSync(root)) {
            try {
                if (Date.now() - fs.statSync(path.join(root, name)).mtimeMs > 24 * 3600 * 1000) {
                    fs.rmSync(path.join(root, name), { recursive: true, force: true });
                }
            } catch { /* in use or gone */ }
        }
        return privateTempDir('coverage', randomUUID());
    },
    dotnetTest: (args, cwd, output, signal) => new Promise(resolve => {
        // Its own process group (outside Windows): Cancel ends dotnet test with the build and test hosts it started (#43)
        const child = spawn('dotnet', args, { cwd, env: { ...process.env, VSTEST_TELEMETRY_OPTEDIN: '0', DOTNET_CLI_TELEMETRY_OPTOUT: '1' }, detached: process.platform !== 'win32', windowsHide: true });
        const cancel = () => { if (child.pid !== undefined) { killProcessTree(child.pid); } };
        if (signal?.aborted) {
            cancel();
        } else {
            signal?.addEventListener('abort', cancel, { once: true });
        }
        child.stdout.on('data', chunk => output(String(chunk)));
        child.stderr.on('data', chunk => output(String(chunk)));
        child.on('error', error => {
            if (!signal?.aborted) {
                output(`${error.message}\n`);
            }
            resolve(null);
        });
        child.on('close', code => {
            signal?.removeEventListener('abort', cancel);
            resolve(signal?.aborted ? null : code);
        });
    }),
    findReports,
    readFile: file => {
        try {
            return fs.readFileSync(file, 'utf8');
        } catch {
            return undefined;
        }
    },
    removeDirectory: directory => fs.rmSync(directory, { recursive: true, force: true }),
    offerCodeCoverage: async projectNames => {
        const add = t('Add {0}', CODE_COVERAGE_PACKAGE);
        const without = t('Run without coverage');
        const answer = await vscode.window.showWarningMessage(
            projectNames.length === 1
                ? t('{0} has no code coverage collector. Add {1} (Microsoft\'s collector for Microsoft.Testing.Platform)?', projectNames[0], CODE_COVERAGE_PACKAGE)
                : t('{0} have no code coverage collector. Add {1} (Microsoft\'s collector for Microsoft.Testing.Platform)?', projectNames.join(', '), CODE_COVERAGE_PACKAGE),
            { modal: true },
            add, without);
        return answer === add ? 'add' : answer === without ? 'without' : undefined;
    },
    addCodeCoverage: async (projectPath, platformVersion) => {
        if (!platformVersion) {
            return t('The version of Microsoft.Testing.Platform of {0} is not known (restore the project).', path.basename(projectPath));
        }
        const details = await PackageBrowseService.getPackageDetails(CODE_COVERAGE_PACKAGE);
        const version = details ? codeCoverageVersionFor(platformVersion, details.versions ?? [], details.dependencies ?? {}) : undefined;
        if (!version) {
            return details
                ? t('No version of {0} fits Microsoft.Testing.Platform {1} of {2}.', CODE_COVERAGE_PACKAGE, platformVersion, path.basename(projectPath))
                : t('{0} was not found in the package sources.', CODE_COVERAGE_PACKAGE);
        }
        const result = await PackageOperationsService.installPackage({ projectPath, packageId: CODE_COVERAGE_PACKAGE, version });
        return result.success ? undefined : result.message;
    },
};
