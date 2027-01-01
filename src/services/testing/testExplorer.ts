import { buildOptionArgs } from '../build/buildOptions';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { privateTempDir } from '../../core/privateTemp';
import { createHash } from 'crypto';
import { spawn } from 'child_process';
import { execFileInTree } from '../../core/processTree';
import { logger } from '../../core/logger';
import { sln } from '../../core/utils';
import { RequestQueue } from '../../core/requestQueue';
import { SolutionService } from '../solution/solutionService';
import { solutionPathSpeller } from '../solution/solutionPathSpeller';
import { realFilePath } from '../shared/linkedFolders';
import { BuildConfiguration } from '../build/buildConfiguration';
import { activeProjectBuild } from '../build/activeBuild';
import { platformProperty } from '../build/configurationManager/configurationManager';
import { DOTNET_TASK_TYPE } from '../build/dotnetTaskProvider';
import { EMIT_GENERATED_FILES } from '../diagnostics/analyzers';
import { Settings } from '../shared/settings';
import { connectTestApp, TestApp, TestNode, TestSession } from './testingPlatformClient';
import { buildTestTree, outcomeOf, TreeEntry } from './testTree';
import { evaluateTestProject, isTestProjectCandidate, MSBUILD_TIMEOUT_SECONDS, ProjectReadError, testFrameworks, testAppCommand, TestProject } from './testProjects';
import { projectTextWithBuildProps } from '../../parsers/buildProps';
import { connectVsTest, VsTestCase, vstestCaseNode, vstestResultNode, VsTestSession } from './vstestClient';
import { clrDebuggerMissing, monoDebugUnsupported, monoVsTestConsole, needsMono, testDebugType } from './monoVsTest';
import { testingPlatformRunSettings, vstestRunSettings } from './runSettings';
import { solutionWorkspaceFolder } from '../solution/workspaceFolders';
import { t } from '../../core/i18n';
import { showsTestAppLog, testBuildVerbosityArgs, type TestVerbosity } from './testVerbosity';
import { DurationStore, memoryDurationStore, TestRunStatus } from './testRunStatus';
import type { CoverageDeps } from './codeCoverage/coverageDeps';
import type { CoverageSink } from './codeCoverage/coverageView';
import { CoverageReport, mergeCoverage, parseCobertura } from './codeCoverage/cobertura';
import { assetsPackages, chooseCoverageCollector, CODE_COVERAGE_PACKAGE, CoverageCollector, testingPlatformCoverageArgs, testingPlatformVersion, vstestCoverageArgs, vstestFilter } from './codeCoverage/coverageCollector';
import { parseTrx } from './codeCoverage/trx';
import { locateClass } from './classLocation';
import { CSHARP_EXTENSIONS } from '../shared/csharpExtensionCheck';
import { backendDebugType } from '../shared/csharpBackend';
import { findMissingRuntime, missingRuntimeMessage } from './missingRuntime';
import { DebounceManager } from '../shared/debounceManager';
import { attachAndWaitForBreakpoints } from './attachReady';

const log = logger('TestExplorer');

/** What the Test Explorer needs from the outside; replaced in tests */
export interface TestExplorerDeps {
    /** Project files of the active solution */
    projects(): string[];
    /** Writes a source file the test platform reports (the PDB's real path) the way the solution is open, under its linked folder (#190) */
    pathSpeller?(): (fsPath: string) => string;
    readProject(projectPath: string): string;
    /** The target frameworks of a multi-targeted project; none for a project with one. ProjectReadError when MSBuild can't read the project */
    frameworks(projectPath: string): Promise<string[]>;
    /** MSBuild's view of a test project, for `framework` when it is multi-targeted. ProjectReadError when MSBuild can't read the project */
    evaluate(projectPath: string, configuration: string, framework?: string, platform?: string): Promise<TestProject | undefined>;
    platform(): NodeJS.Platform;
    /** Saves the open edits, so the build that comes next sees them (Visual Studio saves before Run Tests builds) */
    saveAll?(): Promise<void>;
    /** Builds the project (for one framework of a multi-targeted project); false when the build failed or `signal` stopped it */
    build(projectPath: string, configuration: string, output: (text: string) => void, targetFramework?: string, signal?: AbortSignal, platform?: string): Promise<boolean>;
    /** The configuration and platform the active solution configuration builds the project in (the Configuration Manager's grid) */
    projectBuild?(projectPath: string): ProjectBuild;
    /** Starts the test app with the server arguments, in the debugger for debug runs, with extra environment variables */
    start(project: TestProject, args: string[], debug: boolean, environment: Readonly<Record<string, string>>): Promise<TestApp>;
    /** Starts vstest.console in design mode, connecting to the port (VSTest projects) */
    startVsTest(project: TestProject, port: number): Promise<TestApp>;
    /** Attaches the debugger to a test host VSTest started paused; false when it couldn't */
    attachDebugger(project: TestProject, processId: number): Promise<boolean>;
    /**
     * Whether the `clr` debugger (.NET Framework on Windows) is there: Microsoft's C# extension, whose vsdbg has it. The Open VSX
     * C# extension lists a `clr` type too, but its netcoredbg debugs .NET (Core) only. Unset: assumed
     */
    clrDebugger?(): boolean;
    /** Last write time of the test app, to re-discover only what a build changed */
    modified(file: string): number | undefined;
    /** The content of a run settings file; undefined when it can't be read */
    readRunSettings(file: string): string | undefined;
    /** Whether the Microsoft.Testing.Platform app has the VSTest bridge, which reads run settings (`--settings`) */
    hasVsTestBridge(targetPath: string): boolean;
    /** Writes run settings for `--settings` to a temporary file and gives its path */
    writeRunSettings(content: string): string;
    /** The durations of the last runs, for the time estimate in the status bar (the workspace state) */
    durations: DurationStore;
    /** Run with Coverage (the profile is there only with it) */
    coverage?: CoverageDeps;
    /** The language server's document symbols of a source file, to find a test class's line; undefined when there are none */
    documentSymbols(file: string): Promise<readonly unknown[] | undefined>;
    /** A source file's text, to find a test class's line; undefined when it can't be read */
    readSource(file: string): string | undefined;
    /** How long changes to project files have to stop before the Test Explorer looks at the projects again (PROJECT_CHANGE_DELAY_MS) */
    projectChangeDelayMs?: number;
}

/**
 * How long project file changes have to stop before the test projects are looked at again: a branch switch or a save of
 * several files gives a burst of changes, and each look starts MSBuild for the changed test projects
 */
export const PROJECT_CHANGE_DELAY_MS = 1000;

/** A change of the solution's project list (a project added or removed), in the queue of project file changes */
const PROJECT_LIST = '';

/**
 * Files whose change can make a project a test project or no longer one, or change its target frameworks: MSBuild project
 * files and the Directory.Build.props / .targets that every project below them imports
 */
export function affectsTestProjects(file: string): boolean {
    const name = path.basename(file);
    return /\.[^.]+proj$/i.test(name) || /^Directory\.Build\.(props|targets)$/i.test(name);
}

/**
 * The document symbols of a file open in VS Code (C# extension). Files that are not open are read as text instead: asking for
 * their symbols would open them, and the language server would then analyse every test file of the solution as an open document.
 */
async function openDocumentSymbols(file: string): Promise<readonly unknown[] | undefined> {
    const document = (vscode.workspace.textDocuments ?? []).find(d => d.uri.scheme === 'file' && path.normalize(d.uri.fsPath) === path.normalize(file));
    if (!document) {
        return undefined;
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 3000); });
    try {
        return await Promise.race([
            Promise.resolve(vscode.commands.executeCommand<readonly unknown[] | undefined>('vscode.executeDocumentSymbolProvider', document.uri)),
            timeout,
        ]);
    } finally {
        clearTimeout(timer);
    }
}

function startProcess(project: TestProject, args: string[], environment: Readonly<Record<string, string>>): Promise<TestApp> {
    const start = testAppCommand(project, args);
    const child = spawn(start.command, start.args, {
        cwd: path.dirname(project.projectPath),
        env: { ...process.env, TESTINGPLATFORM_TELEMETRY_OPTOUT: '1', ...environment },
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', error => { output += String(error); });
    return Promise.resolve({ kill: () => { child.kill(); }, output: () => output, onExit: listener => { child.once('exit', listener); } });
}

async function startInDebugger(project: TestProject, args: string[], environment: Readonly<Record<string, string>>): Promise<TestApp> {
    const name = `Debug tests: ${path.parse(project.projectPath).name}`;
    let session: vscode.DebugSession | undefined;
    const listener = vscode.debug.onDidStartDebugSession(started => {
        if (started.name === name) {
            session = started;
        }
    });
    const started = await vscode.debug.startDebugging(solutionWorkspaceFolder(), {
        type: backendDebugType(testDebugType(project, process.platform) ?? 'coreclr'),
        request: 'launch',
        name,
        program: project.targetPath,
        args,
        cwd: path.dirname(project.projectPath),
        env: { TESTINGPLATFORM_TELEMETRY_OPTOUT: '1', ...environment },
        console: 'internalConsole',
    });
    listener.dispose();
    if (!started) {
        throw new Error(t('The debugger could not be started (is a C# extension installed?).'));
    }
    return { kill: () => { void vscode.debug.stopDebugging(session); }, output: () => '' };
}

/**
 * The SDK's vstest.console.dll in design mode; for .NET Framework projects outside Windows the TestPlatform
 * package's vstest.console.exe under Mono instead (see monoVsTest.ts)
 */
async function startVsTestConsole(project: TestProject, port: number): Promise<TestApp> {
    const [command, consolePath] = needsMono(project, process.platform) ? ['mono', await monoVsTestConsole()] : ['dotnet', project.vstestConsolePath!];
    const child = spawn(command, [consolePath, `--port:${port}`, `--parentprocessid:${process.pid}`], {
        cwd: path.dirname(project.projectPath),
        env: { ...process.env, VSTEST_TELEMETRY_OPTEDIN: '0' },
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', error => { output += String(error); });
    return { kill: () => { child.kill(); }, output: () => output, onExit: listener => { child.once('exit', listener); } };
}

async function attachToTestHost(project: TestProject, processId: number): Promise<boolean> {
    return attachAndWaitForBreakpoints(vscode.debug, solutionWorkspaceFolder(), {
        type: backendDebugType(testDebugType(project, process.platform) ?? 'coreclr'),
        request: 'attach',
        name: `Debug tests: ${path.parse(project.projectPath).name}`,
        processId,
    });
}

/**
 * The build before a test run: the project, for one framework of a multi-targeted one, with the build options. Without MSBuild's
 * node reuse whatever `shinobi.build.reuseNodes` says: a worker process an earlier build left running is neither below this build
 * (taskkill /T) nor in its process group, so the tool of an `Exec` task that ran in it outlived Cancel (#43); the build's own nodes
 * are its children and end with it
 */
export function testBuildArgs(projectPath: string, configuration: string, targetFramework: string | undefined, emitGeneratedFiles: boolean, buildOptions: readonly string[], verbosity: TestVerbosity = 'minimal', platform?: string): string[] {
    return ['build', projectPath, '--configuration', configuration, ...platformProperty(platform), ...(targetFramework ? ['--framework', targetFramework] : []),
        '-nologo', '-consoleLoggerParameters:NoSummary', ...(emitGeneratedFiles ? [EMIT_GENERATED_FILES] : []), ...testBuildVerbosityArgs(verbosity),
        ...buildOptions.filter(option => option !== NO_NODE_REUSE), NO_NODE_REUSE];
}

const NO_NODE_REUSE = '-nodeReuse:false';

const defaultDeps: Omit<TestExplorerDeps, 'durations'> = {
    saveAll: async () => { await vscode.workspace.saveAll(false); },
    projects: () => [...(SolutionService.getActiveSolution()?.projects.keys() ?? [])],
    pathSpeller: solutionPathSpeller,
    readProject: projectPath => projectTextWithBuildProps(projectPath),
    frameworks: testFrameworks,
    evaluate: evaluateTestProject,
    platform: () => process.platform,
    projectBuild: activeProjectBuild,
    build: (projectPath, configuration, output, targetFramework, signal, platform) => new Promise(resolve => {
        // Cancel ends the build with the tools it started (#43); the output is not capped (thousands of warnings are more than
        // execFile's default 1 MiB, which killed the build and reported it as failed)
        // by the real path, as the Build command does (#190: through a linked folder MSBuild would see projects under two spellings)
        execFileInTree('dotnet', testBuildArgs(realFilePath(projectPath), configuration, targetFramework, Settings.emitGeneratedFiles(), buildOptionArgs(Settings.buildOptions()), Settings.testVerbosity(), platform),
            { cwd: path.dirname(realFilePath(projectPath)), timeout: 600000 }, signal, (error, stdout, stderr) => {
                output(`${stdout}${stderr}`);
                resolve(!error);
            });
    }),
    start: (project, args, debug, environment) => debug ? startInDebugger(project, args, environment) : startProcess(project, args, environment),
    startVsTest: startVsTestConsole,
    attachDebugger: attachToTestHost,
    clrDebugger: () => vscode.extensions.getExtension(CSHARP_EXTENSIONS.microsoft) !== undefined,
    modified: file => {
        try {
            return fs.statSync(file).mtimeMs;
        } catch {
            return undefined;
        }
    },
    readRunSettings: file => {
        try {
            return fs.readFileSync(file, 'utf8');
        } catch {
            return undefined;
        }
    },
    documentSymbols: openDocumentSymbols,
    readSource: file => {
        try {
            return fs.readFileSync(file, 'utf8');
        } catch {
            return undefined;
        }
    },
    hasVsTestBridge: targetPath => fs.existsSync(path.join(path.dirname(targetPath), 'Microsoft.Testing.Extensions.VSTestBridge.dll')),
    writeRunSettings: content => {
        // One file per content: concurrent runs of projects with different settings don't overwrite each other
        const folder = privateTempDir('runsettings');
        // The temp folder is not emptied on Windows: files of earlier sessions go
        for (const name of fs.readdirSync(folder)) {
            try {
                if (Date.now() - fs.statSync(path.join(folder, name)).mtimeMs > 24 * 3600 * 1000) {
                    fs.rmSync(path.join(folder, name), { force: true });
                }
            } catch { /* in use or gone */ }
        }
        const file = path.join(folder, `${createHash('sha256').update(content).digest('hex').slice(0, 16)}.runsettings`);
        fs.writeFileSync(file, content, 'utf8');
        return file;
    },
};

/** Test projects processed at once when refreshing, so a solution with many doesn't start dozens of dotnet processes */
const dotnetQueue = new RequestQueue(4);

/** Builds one at a time: test projects share the projects they reference, and two builds writing the same `bin/` and `obj/` fail with "file in use" */
const buildQueue = new RequestQueue(1);

/** The first error lines of a build's output ("Build failed: x.cs(1,1): error CS1002: ; expected"), which no Problems panel shows for MSBuild and NuGet errors */
export function buildFailure(output: string): string {
    const errors = output.split(/\r?\n/).filter(line => /:\s*error\s+\w+:/i.test(line)).map(line => line.trim());
    return errors.length > 0 ? `Build failed:\n${[...new Set(errors)].slice(0, 3).join('\n')}` : 'Build failed';
}

/** The lines of the tests below a tree entry in `file` (only the class's own tests and cases, not those of its nested classes) */
function testLines(entry: TreeEntry, file: string): Set<number> {
    const lines = new Set<number>();
    const visit = (e: TreeEntry) => {
        if (e.line !== undefined && e.file === file) {
            lines.add(e.line);
        }
        e.children.forEach(visit);
    };
    entry.children.forEach(visit);
    return lines;
}

const terminal = (text: string) => text.replace(/\r?\n/g, '\r\n');

/** The description of a test project item whose test app isn't built: nothing to discover yet */
export const NOT_BUILT = 'not built yet: Run or refresh builds it';

/** One test item per project, and per target framework when the project has several */
/** A token cancelled when either of the two is (they stay subscribed until `dispose`) */
function eitherToken(first: vscode.CancellationToken, second: vscode.CancellationToken | undefined): { token: vscode.CancellationToken; dispose(): void } {
    const listeners = new Set<(value: unknown) => unknown>();
    let cancelled = false;
    const cancel = () => {
        if (!cancelled) {
            cancelled = true;
            listeners.forEach(listener => listener(undefined));
        }
    };
    const subscriptions = [first, second].flatMap(token => token ? [token.onCancellationRequested(cancel)] : []);
    const token: vscode.CancellationToken = {
        get isCancellationRequested() { return cancelled || first.isCancellationRequested || !!second?.isCancellationRequested; },
        onCancellationRequested: (listener: (value: unknown) => unknown) => {
            listeners.add(listener);
            return { dispose: () => { listeners.delete(listener); } };
        },
    };
    return { token, dispose: () => subscriptions.forEach(subscription => subscription.dispose()) };
}

const stateKey = (project: TestProject) => project.targetFramework ? `${project.projectPath}|${project.targetFramework}` : project.projectPath;

/** A project's configuration and platform */
export interface ProjectBuild {
    configuration: string;
    platform: string;
}

const buildKey = (target: ProjectBuild) => `${target.configuration}|${target.platform}`;

interface ProjectState {
    project: TestProject;
    /** The configuration and platform it was evaluated for (buildKey): another one has another test app */
    target?: string;
    item: vscode.TestItem;
    discoveredAt?: number;
    /** MSBuild could not read the project file at the last look: the item says why and keeps its tests until it reads again */
    unreadable?: true;
}

/** A project in a run: its tests to run, or undefined for all of them */
interface ProjectRun {
    readonly state: ProjectState;
    readonly items: vscode.TestItem[] | undefined;
}

/** A Run with Coverage: the reports of its projects so far, and the projects that run without coverage (or not at all) */
interface CoverageRun {
    readonly deps: CoverageDeps;
    readonly reports: CoverageReport[];
    /** By project file, what the user answered: run without coverage, skipped (Cancel), or the collector was added */
    readonly answers: Map<string, 'without' | 'skip' | 'added'>;
}

/** How a project's run collects coverage */
interface ProjectCoverage {
    readonly collector: Exclude<CoverageCollector, 'none'>;
    /** The project's own, empty results folder */
    readonly directory: string;
    readonly signal: AbortSignal;
}

/** `Namespace.Class.Method` of a Microsoft.Testing.Platform test, as VSTest's filter and TRX name it */
/**
 * The name of a theory row that xUnit found only while running (`[MemberData]` whose data is not serializable): its result comes with
 * the id of the discovered theory and the row's own name (`X.Tests.HasArea(shape: Shape -1)` for `X.Tests.HasArea`). The theory is one
 * item, as in Visual Studio, so its message names the row: `HasArea(shape: Shape -1)` (#187). Undefined for a result with the test's own name.
 */
function rowName(discovered: TestNode | undefined, result: TestNode, label: string): string | undefined {
    const name = discovered?.['display-name'];
    const reported = result['display-name'];
    return name && reported !== name && reported.startsWith(`${name}(`) ? `${label}${reported.slice(name.length)}` : undefined;
}

function fullyQualifiedName(node: TestNode): string {
    return node['location.type'] && node['location.method']
        ? `${node['location.type']}.${node['location.method'].replace(/\(.*$/, '')}`
        : node['display-name'].replace(/\(.*$/, '');
}

/** The ".NET Tests" controller: the tests of the active solution in the Test Explorer, Microsoft.Testing.Platform and VSTest projects */
export class TestExplorer implements vscode.Disposable {
    readonly controller: vscode.TestController;
    private readonly deps: TestExplorerDeps;
    private readonly states = new Map<string, ProjectState>();
    private readonly nodes = new Map<vscode.TestItem, TestNode>();
    /** VSTest's own test cases by uid: running selected tests passes them back */
    /** VSTest's test cases by project item (a framework of a multi-targeted project) and id: the frameworks' cases can share an id (xUnit v2) */
    private readonly vstestCases = new Map<string, Map<string, VsTestCase>>();
    private readonly disposables: vscode.Disposable[] = [];
    private refreshing: Promise<void> | undefined;
    private readonly coverage: CoverageSink | undefined;
    /** The candidates (test projects by their text) the last refreshes looked at; a project not among them is new */
    private seen = new Set<string>();
    /** Changed project files (PROJECT_LIST: the project list), looked at once their burst is over */
    private readonly projectChanges: DebounceManager<string>;

    constructor(deps: Partial<TestExplorerDeps> = {}) {
        this.deps = { ...defaultDeps, durations: memoryDurationStore(), ...deps };
        this.projectChanges = new DebounceManager(files => this.refresh(false, this.projectsAffectedBy(files)),
            this.deps.projectChangeDelayMs ?? PROJECT_CHANGE_DELAY_MS, { deduplicateKey: file => file });
        this.controller = vscode.tests.createTestController('shinobi-dotnet-tests', '.NET Tests');
        this.controller.resolveHandler = async item => {
            if (!item) {
                await this.refresh(false);
            }
        };
        this.controller.refreshHandler = () => this.refresh(true);
        this.controller.createRunProfile(t('Run'), vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token, false), true);
        this.controller.createRunProfile(t('Debug'), vscode.TestRunProfileKind.Debug, (request, token) => this.run(request, token, true), true);
        if (this.deps.coverage) {
            const profile = this.controller.createRunProfile(t('Run with Coverage'), vscode.TestRunProfileKind.Coverage, (request, token) => this.run(request, token, false, true), true);
            this.coverage = this.deps.coverage.view(this.controller, profile);
            this.disposables.push(this.coverage);
        }

        this.disposables.push(
            this.controller,
            // A build (Ctrl+Shift+B, the context menu, F5's pre-build) may have changed tests
            vscode.tasks.onDidEndTaskProcess(event => {
                const task = event.execution.task;
                const isBuild = (task.definition.type === DOTNET_TASK_TYPE && ['build', 'rebuild'].includes(task.definition.action))
                    || task.name === 'StartupPreBuild';
                if (isBuild && event.exitCode === 0 && Settings.discoverTestsAfterBuild()) {
                    void this.refresh(false);
                }
            }),
            BuildConfiguration.onDidChange(() => void this.refresh(false)),
            this.projectChanges,
        );
    }

    /**
     * Updates the test projects and discovers those whose build changed (all of them after building them first).
     * With `only`, MSBuild evaluates only those projects (and test projects new in the solution); the others keep what they have.
     */
    refresh(build: boolean, only?: ReadonlySet<string>): Promise<void> {
        const previous = this.refreshing ?? Promise.resolve();
        const next = previous.then(() => this.doRefresh(build, only)).catch(error => log.error('Refreshing tests failed:', error));
        this.refreshing = next;
        return next;
    }

    /**
     * Project files changed on disk (an edit in VS Code or outside it, a branch switch): once the changes stop, the test projects
     * among them are evaluated again without a build. A framework taken out of TargetFrameworks loses its item, a new one shows
     * "not built yet", a project that got or lost its test packages comes or goes. Files that are no project or props file are ignored.
     */
    projectFilesChanged(files: readonly string[]): void {
        files.filter(affectsTestProjects).forEach(file => this.projectChanges.trigger(path.normalize(file)));
    }

    /** The solution's project list changed: test projects added to it are listed, removed ones go (once a burst of changes is over) */
    solutionChanged(): void {
        this.projectChanges.trigger(PROJECT_LIST);
    }

    /** The comparable form of a path (Windows paths are not case-sensitive) */
    private pathKey(file: string): string {
        const normalized = path.normalize(file);
        return this.deps.platform() === 'win32' ? normalized.toLowerCase() : normalized;
    }

    /** The projects of the solution that changed files belong to: a project file itself, every project below a Directory.Build.props */
    private projectsAffectedBy(files: readonly string[]): Set<string> {
        const projects = this.deps.projects().map(projectPath => ({ projectPath, key: this.pathKey(projectPath) }));
        const affected = new Set<string>();
        for (const file of files.filter(file => file !== PROJECT_LIST).map(file => this.pathKey(file))) {
            if (/^directory\.build\./i.test(path.basename(file))) {
                // A drive root's folder (C:\, /) already ends with the separator
                const folder = path.dirname(file);
                const prefix = folder.endsWith(path.sep) ? folder : folder + path.sep;
                projects.filter(({ key }) => key.startsWith(prefix)).forEach(({ key }) => affected.add(key));
            } else {
                affected.add(file);
            }
        }
        return affected;
    }

    /**
     * Visual Studio's "Run Tests" / "Debug Tests" on a Solution Explorer node: the tests of the solution,
     * a project, or the classes in a folder or file. Builds and discovers first when they aren't known yet.
     */
    async runTestsAt(fsPath: string, debug: boolean): Promise<void> {
        if (this.states.size === 0) {
            await this.refresh(false);
        }
        let include = this.itemsAt(fsPath);
        if (include.length === 0) {
            await this.refresh(true);
            include = this.itemsAt(fsPath);
        }
        if (include.length === 0) {
            vscode.window.showInformationMessage(t('No tests found in {0}.', path.basename(fsPath)));
            return;
        }

        void vscode.commands.executeCommand('workbench.view.testing.focus');
        const cancellation = new vscode.CancellationTokenSource();
        try {
            await this.run(new vscode.TestRunRequest(include), cancellation.token, debug);
        } finally {
            cancellation.dispose();
        }
    }

    /** The outermost test items of a solution (all projects), project, folder or file */
    private itemsAt(fsPath: string): vscode.TestItem[] {
        const roots: vscode.TestItem[] = [];
        this.controller.items.forEach(item => roots.push(item));
        if (sln(fsPath)) {
            return roots;
        }
        const found: vscode.TestItem[] = [];
        const visit = (item: vscode.TestItem) => {
            const itemPath = item.uri?.fsPath;
            if (itemPath && (itemPath === fsPath || itemPath.startsWith(fsPath + path.sep))) {
                found.push(item);
            } else {
                item.children.forEach(visit);
            }
        };
        roots.forEach(visit);
        return found;
    }

    private async doRefresh(build: boolean, only?: ReadonlySet<string>): Promise<void> {
        const candidates = this.deps.projects().filter(projectPath => {
            try {
                return isTestProjectCandidate(this.deps.readProject(projectPath));
            } catch {
                return false;
            }
        });

        for (const [key, { project }] of [...this.states]) {
            if (!candidates.includes(project.projectPath)) {
                this.dropState(key);
            }
        }

        // After a change of some project files: those, and the candidates no refresh has looked at yet (new in the solution, or a test package added)
        const seen = this.seen;
        this.seen = new Set(candidates.map(projectPath => this.pathKey(projectPath)));
        // ... and those the solution now builds in another configuration or platform (the Configuration Manager's grid)
        const remapped = (projectPath: string) => [...this.states.values()].some(state => state.project.projectPath === projectPath && state.target !== buildKey(this.targetOf(projectPath)));
        const evaluated = only ? candidates.filter(projectPath => only.has(this.pathKey(projectPath)) || !seen.has(this.pathKey(projectPath)) || remapped(projectPath)) : candidates;

        // A few test projects at a time: each step starts dotnet (MSBuild, the build, the test app)
        await Promise.all(evaluated.map(projectPath => dotnetQueue.next(() => this.refreshProject(projectPath, build).catch(error => {
            if (!(error instanceof ProjectReadError)) {
                throw error;
            }
            this.projectUnreadable(projectPath, error);
        }))));
    }

    /**
     * MSBuild could not read the project file (a saved typo, an SDK global.json asks for that isn't installed, a missing import):
     * its items stay with their tests, as in Visual Studio, and say why with MSBuild's first error line; the whole text is in the log
     */
    private projectUnreadable(projectPath: string, error: ProjectReadError): void {
        log.error(`MSBuild could not read ${projectPath} (${error.kind}):`, error.message);
        // A timeout or a missing dotnet is not the project file's fault
        const reason = error.kind === 'timeout' ? t('{0} did not answer within {1} seconds.', 'MSBuild', MSBUILD_TIMEOUT_SECONDS)
            : error.kind === 'noDotnet' ? t('dotnet was not found: is the .NET SDK installed and on the PATH?')
                : t('The project file cannot be read: {0}', error.message.split(/\r?\n/).find(line => line.trim() !== '')?.trim() ?? '');
        for (const state of this.states.values()) {
            if (state.project.projectPath === projectPath) {
                state.unreadable = true;
                state.item.error = reason;
                // On the row as well, as for a failed discovery (VS Code shows a new error only once the tree is drawn again)
                state.item.description = reason;
            }
        }
    }

    /** Evaluates a test project again (each framework), builds it when asked, and discovers what changed */
    /** What the active solution configuration builds the project in, as Visual Studio's Test Explorer builds and runs it */
    private targetOf(projectPath: string): ProjectBuild {
        return this.deps.projectBuild?.(projectPath) ?? { configuration: BuildConfiguration.active, platform: BuildConfiguration.activePlatform };
    }

    private async refreshProject(projectPath: string, build: boolean): Promise<void> {
        const target = this.targetOf(projectPath);
        const { configuration, platform } = target;
        const frameworks = await this.deps.frameworks(projectPath);
        // Items of frameworks the project no longer has (or of the project as a whole, now that it has several) go at once, not
        // after the other frameworks were evaluated and discovered
        const expected = new Set(frameworks.length > 0 ? frameworks.map(framework => `${projectPath}|${framework}`) : [projectPath]);
        for (const [key, { project }] of [...this.states]) {
            if (project.projectPath === projectPath && !expected.has(key)) {
                this.dropState(key);
            }
        }
        const kept = new Set<string>();
        // Every target framework is tested, as in Visual Studio. Their builds share obj/, so one after the other
        for (const framework of frameworks.length > 0 ? frameworks : [undefined]) {
            const project = await this.deps.evaluate(projectPath, configuration, framework, platform);
            if (!project) {
                continue;
            }
            if (project.targetFramework) {
                log.info(`${path.basename(projectPath)}: testing ${project.targetFramework}`);
            }
            if (!project.testingPlatform && !project.vstestConsolePath) {
                log.info(`${path.basename(projectPath)} uses VSTest, but MSBuild doesn't say where vstest.console is`);
                continue;
            }
            const key = stateKey(project);
            kept.add(key);
            let state = this.states.get(key);
            if (!state || state.project.targetPath !== project.targetPath) {
                // The item it replaces (another configuration's build: Release and back) takes its tests' nodes with it, or they stay
                // in the map for good, one tree per switch
                if (state) {
                    this.forgetChildren(state.item);
                }
                const name = path.parse(projectPath).name;
                const item = this.controller.createTestItem(key, project.targetFramework ? `${name} (${project.targetFramework})` : name, vscode.Uri.file(projectPath));
                this.controller.items.add(item);
                state = { project, item };
                this.states.set(key, state);
            } else {
                // What MSBuild says now (a restore since, a run settings file set)
                state.project = project;
            }
            state.target = buildKey(target);
            // It reads again: what discovery says from here on
            if (state.unreadable) {
                delete state.unreadable;
                state.item.error = undefined;
                state.item.description = '';
            }
            if (build) {
                let output = '';
                if (!await buildQueue.next(() => this.deps.build(projectPath, configuration, text => { output += text; }, project.targetFramework, undefined, platform))) {
                    state.item.error = buildFailure(output);
                    log.info(`${path.basename(projectPath)}: ${buildFailure(output)}`);
                    continue;
                }
                // The build restored it: MSBuild now knows whether it is a test project and how its tests run
                if (state.project.notRestored) {
                    const restored = await this.deps.evaluate(projectPath, configuration, framework, platform);
                    if (!restored) {
                        kept.delete(key);
                        continue;
                    }
                    state.project = restored;
                }
            }
            await this.discoverIfChanged(state);
        }
        // A framework taken out of the project file
        for (const [key, { project }] of [...this.states]) {
            if (project.projectPath === projectPath && !kept.has(key)) {
                this.dropState(key);
            }
        }
    }

    private dropState(key: string): void {
        const gone = this.controller.items.get(key);
        if (gone) {
            this.forgetChildren(gone);
        }
        this.controller.items.delete(key);
        this.states.delete(key);
        this.vstestCases.delete(key);
    }

    /**
     * Discovers the tests of the project when its build changed since the last discovery (or that failed).
     * Without a build there is nothing to discover: the project item says so instead of looking empty.
     */
    private async discoverIfChanged(state: ProjectState): Promise<void> {
        const modified = this.deps.modified(state.project.targetPath);
        // Not restored (a fresh clone, a test package added since the last restore): the build that is there is not a test app yet
        if (modified === undefined || state.project.notRestored) {
            state.item.description = NOT_BUILT;
            return;
        }
        if (modified !== state.discoveredAt && await this.discover(state)) {
            state.discoveredAt = modified;
        }
    }

    /** False when discovering failed (the reason is on the project item) */
    private async discover(state: ProjectState): Promise<boolean> {
        const discovered: TestNode[] = [];
        try {
            if (state.project.testingPlatform) {
                const settings = this.testingPlatformSettings(state.project);
                const session = await connectTestApp(args => this.deps.start(state.project, [...args, ...settings.args], false, settings.environment));
                session.onUpdate(nodes => discovered.push(...nodes.filter(node => node['execution-state'] === 'discovered')));
                await session.discover();
                await session.close();
            } else {
                const session = await connectVsTest(port => this.deps.startVsTest(state.project, port));
                // vstest.console says in a log message why the test host did not start (a missing runtime)
                const logs: string[] = [];
                session.onLog(message => logs.push(message));
                try {
                    const cases = new Map<string, VsTestCase>();
                    for (const testCase of await session.discover([state.project.targetPath], this.vstestSettings(state.project))) {
                        cases.set(testCase.Id, testCase);
                        discovered.push(vstestCaseNode(testCase));
                    }
                    this.vstestCases.set(state.item.id, cases);
                } finally {
                    await session.close();
                }
                const missingRuntime = logs.find(message => findMissingRuntime(message));
                if (discovered.length === 0 && missingRuntime) {
                    throw new Error(missingRuntime);
                }
            }
        } catch (error) {
            log.error(`Discovering the tests of ${state.project.projectPath} failed:`, error);
            const text = error instanceof Error ? error.message : String(error);
            // A runtime the host did not find is named plainly ("net9.0: the .NET 9.0 runtime is not installed"), the host's output is in the log
            const missingRuntime = missingRuntimeMessage(text);
            state.item.error = missingRuntime ?? t('Discovering tests failed: {0}', text);
            // The short message on the row as well: VS Code shows the error of an item already in the tree, without children, only once
            // the tree is drawn again (a run, Clear All Results), and until then the row said nothing; an item without tests can't be opened.
            // Not undefined: VS Code keeps the old description when it is set to undefined
            state.item.description = missingRuntime ?? t('Discovering tests failed: {0}', text.split(/\r?\n/).find(line => line.trim() !== '')?.trim() ?? '');
            return false;
        }
        state.item.error = undefined;
        state.item.description = '';
        // The old tree goes: its items and their nodes would otherwise stay in the maps for good (one tree per discovery)
        this.forgetChildren(state.item);
        const classes: { entry: TreeEntry; item: vscode.TestItem }[] = [];
        // The tests' files as the solution is open: under a linked folder the build wrote the real path into the PDB, and VS Code shows a
        // test's gutter glyph only in the file of the item's path (#190)
        const spell = this.deps.pathSpeller?.() ?? ((fsPath: string) => fsPath);
        const located = discovered.map(node => (node['location.file'] ? { ...node, 'location.file': spell(node['location.file']) } : node));
        const items = buildTestTree(located).map(entry => this.toItem(entry, classes));
        await this.placeClasses(classes);
        state.item.children.replace(items);
        return true;
    }

    /**
     * Gives each class the line of its declaration, so its gutter glyph (its state, a run of the class) is on that line and not on its
     * first test's. A class whose declaration isn't found gets no glyph, nor does one declared on a line of its tests (one glyph for both).
     */
    private async placeClasses(classes: readonly { entry: TreeEntry; item: vscode.TestItem }[]): Promise<void> {
        const symbols = new Map<string, Promise<readonly unknown[] | undefined>>();
        const texts = new Map<string, string | undefined>();
        const sources = {
            symbols: (file: string) => {
                if (!symbols.has(file)) {
                    symbols.set(file, this.deps.documentSymbols(file).catch(() => undefined));
                }
                return symbols.get(file)!;
            },
            text: (file: string) => {
                if (!texts.has(file)) {
                    texts.set(file, this.deps.readSource(file));
                }
                return texts.get(file);
            },
        };
        await Promise.all(classes.map(async ({ entry, item }) => {
            if (!entry.file || !entry.type) {
                return;
            }
            try {
                const line = await locateClass(entry.file, entry.type, entry.testLine, sources);
                if (line !== undefined && !testLines(entry, entry.file).has(line)) {
                    item.range = new vscode.Range(line - 1, 0, line - 1, 0);
                }
            } catch (error) {
                log.warn(`Finding the declaration of ${entry.type} failed:`, error);
            }
        }));
    }

    /** Drops the nodes of the items below `item` from the map */
    private forgetChildren(item: vscode.TestItem): void {
        item.children.forEach(child => {
            this.forgetChildren(child);
            this.nodes.delete(child);
        });
    }

    private toItem(entry: TreeEntry, classes: { entry: TreeEntry; item: vscode.TestItem }[]): vscode.TestItem {
        const item = this.controller.createTestItem(entry.id, entry.label, entry.file ? vscode.Uri.file(entry.file) : undefined);
        if (entry.line !== undefined) {
            item.range = new vscode.Range(entry.line - 1, 0, entry.line - 1, 0);
        }
        if (entry.node) {
            this.nodes.set(item, entry.node);
        }
        if (entry.kind === 'class') {
            classes.push({ entry, item });
        }
        item.children.replace(entry.children.map(child => this.toItem(child, classes)));
        return item;
    }

    private projectOf(item: vscode.TestItem): ProjectState | undefined {
        let root = item;
        while (root.parent) {
            root = root.parent;
        }
        return this.states.get(root.id);
    }

    /** The items of the tree below `root` for `items`: each itself while it is still in the tree, else the item that took its id */
    private currentItems(root: vscode.TestItem, items: readonly vscode.TestItem[]): vscode.TestItem[] {
        if (items.every(item => this.nodes.has(item))) {
            return [...items];
        }
        const byId = new Map<string, vscode.TestItem>();
        const collect = (item: vscode.TestItem) => {
            if (this.nodes.has(item)) {
                byId.set(item.id, item);
            }
            item.children.forEach(collect);
        };
        collect(root);
        return items.flatMap(item => this.nodes.has(item) ? [item] : byId.has(item.id) ? [byId.get(item.id)!] : []);
    }

    private leaves(item: vscode.TestItem, exclude: readonly vscode.TestItem[]): vscode.TestItem[] {
        if (exclude.includes(item)) {
            return [];
        }
        if (this.nodes.has(item)) {
            return [item];
        }
        const result: vscode.TestItem[] = [];
        item.children.forEach(child => result.push(...this.leaves(child, exclude)));
        return result;
    }

    private async run(request: vscode.TestRunRequest, requestToken: vscode.CancellationToken, debug: boolean, withCoverage = false): Promise<void> {
        // Coverage shown so far was measured on other code or tests than this run's
        if (!withCoverage) {
            this.coverage?.clear('a test run started');
        }
        // The refresh on load may still be adding test projects: run all of them, not those found so far
        await this.refreshing;
        if (this.states.size === 0) {
            await this.refresh(false);
        }
        const exclude = request.exclude ?? [];
        const roots: vscode.TestItem[] = [];
        if (request.include) {
            roots.push(...request.include);
        } else {
            this.controller.items.forEach(item => roots.push(item));
        }

        // Per project: the tests to run, or everything when the whole project was asked for
        const byProject = new Map<ProjectState, { items: Set<vscode.TestItem>; all: boolean }>();
        for (const root of roots) {
            const state = this.projectOf(root);
            if (!state) {
                continue;
            }
            const entry = byProject.get(state) ?? { items: new Set(), all: false };
            // By id: a refresh may have replaced the project's item since the request was made
            entry.all ||= root.id === state.item.id && exclude.length === 0;
            this.leaves(root, exclude).forEach(item => entry.items.add(item));
            byProject.set(state, entry);
        }

        const run = this.controller.createTestRun(request);
        // The Testing view's Cancel cancels the run's own token; the handler's token is only the profile's (a run started from the
        // Solution Explorer has none that Cancel reaches, #147)
        const linked = eitherToken(requestToken, run.token);
        const token = linked.token;
        // The time left in the status bar; not for Debug, where breakpoints are no test time
        const status = debug ? undefined : new TestRunStatus(this.deps.durations, [...byProject.values()].flatMap(({ items }) => [...items].map(item => item.id)));
        // VSTest projects with the same vstest.console and run settings file run in one session, as in Visual Studio:
        // that is where the run settings' MaxCpuCount runs test assemblies in parallel. Projects that run through
        // Mono's vstest.console (.NET Framework outside Windows) are a group of their own.
        const vstestGroups = new Map<string, ProjectRun[]>();
        // Cancel stops the build that is running, not only the ones that follow
        const cancelled = new AbortController();
        const cancelListener = token.onCancellationRequested(() => cancelled.abort());
        const coverage: CoverageRun | undefined = withCoverage && this.deps.coverage ? { deps: this.deps.coverage, reports: [], answers: new Map() } : undefined;
        try {
            await this.deps.saveAll?.();
            if (coverage) {
                await this.offerCodeCoverage([...byProject.keys()].filter(state => this.collectorOf(state.project, coverage) === 'none'), coverage);
            }
            for (const [state, { items, all }] of byProject) {
                if (token.isCancellationRequested) {
                    break;
                }
                items.forEach(item => run.enqueued(item));
                let output = '';
                const target = this.targetOf(state.project.projectPath);
                const built = await this.deps.build(state.project.projectPath, target.configuration, text => { output += text; run.appendOutput(terminal(text)); }, state.project.targetFramework, cancelled.signal, target.platform);
                if (token.isCancellationRequested) {
                    break;
                }
                if (!built) {
                    items.forEach(item => { run.errored(item, new vscode.TestMessage(buildFailure(output))); status?.result(item.id); });
                    continue;
                }
                // Evaluated before its first restore: how its tests run (Microsoft.Testing.Platform or VSTest) is known now.
                // Evaluated for another configuration or platform (the grid changed since): its test app is another one
                if (state.project.notRestored || state.target !== buildKey(target)) {
                    const evaluated = await this.deps.evaluate(state.project.projectPath, target.configuration, state.project.targetFramework, target.platform).catch(() => undefined);
                    if (evaluated) {
                        state.project = evaluated;
                        state.target = buildKey(target);
                    }
                }
                // Not discovered for this build yet (never built, or a framework not built before): discover first,
                // so the results have tests to go to and the tree fills in
                await this.discoverIfChanged(state);
                if (all && items.size === 0) {
                    const leaves = this.leaves(state.item, []);
                    leaves.forEach(item => run.enqueued(item));
                    status?.expect(leaves.map(item => item.id));
                }
                // Discovered again (the build changed the test app): the tree's items are new ones, the tests asked for are those of the same id
                const asked = all ? undefined : this.currentItems(state.item, [...items]);
                asked?.filter(item => !items.has(item)).forEach(item => run.enqueued(item));
                const projectRun: ProjectRun = { state, items: asked };
                if (coverage) {
                    await this.runWithCoverage(projectRun, run, token, status, coverage, cancelled.signal);
                } else if (state.project.testingPlatform) {
                    await this.runProjects([projectRun], run, token, debug, status);
                } else {
                    const vstestConsole = needsMono(state.project, this.deps.platform()) ? 'mono' : state.project.vstestConsolePath;
                    const key = JSON.stringify([vstestConsole, state.project.runSettingsPath ?? '']);
                    vstestGroups.set(key, [...(vstestGroups.get(key) ?? []), projectRun]);
                }
            }
            for (const group of vstestGroups.values()) {
                if (token.isCancellationRequested) {
                    break;
                }
                await this.runProjects(group, run, token, debug, status);
            }
            if (coverage && coverage.reports.length > 0 && !token.isCancellationRequested) {
                this.coverage?.add(run, mergeCoverage(coverage.reports));
            }
        } finally {
            cancelListener.dispose();
            linked.dispose();
            status?.end();
            run.end();
        }
    }

    /** The collector of a project from its restored packages (none known before the first restore) */
    private collectorOf(project: TestProject, coverage: CoverageRun): CoverageCollector {
        const assets = coverage.deps.readAssets(project);
        return chooseCoverageCollector(project.testingPlatform, assets === undefined ? undefined : assetsPackages(assets, project.targetFramework));
    }

    /**
     * Microsoft.Testing.Platform projects without a collector: one question whether to add Microsoft.Testing.Extensions.CodeCoverage
     * (in the version their platform needs) or to run them without coverage; never added without asking
     */
    private async offerCodeCoverage(states: readonly ProjectState[], coverage: CoverageRun): Promise<void> {
        const projects = [...new Map(states.filter(state => !coverage.answers.has(state.project.projectPath)).map(state => [state.project.projectPath, state.project])).values()];
        if (projects.length === 0) {
            return;
        }
        const answer = await coverage.deps.offerCodeCoverage(projects.map(project => path.parse(project.projectPath).name));
        for (const project of projects) {
            if (answer !== 'add') {
                coverage.answers.set(project.projectPath, answer ?? 'skip');
                continue;
            }
            const assets = coverage.deps.readAssets(project);
            const problem = await coverage.deps.addCodeCoverage(project.projectPath, testingPlatformVersion(assets === undefined ? undefined : assetsPackages(assets, project.targetFramework)));
            if (problem) {
                void vscode.window.showErrorMessage(t('{0} could not be added to {1}: {2}', CODE_COVERAGE_PACKAGE, path.basename(project.projectPath), problem));
                coverage.answers.set(project.projectPath, 'without');
            } else {
                coverage.answers.set(project.projectPath, 'added');
            }
        }
    }

    /** Runs a project's tests with the collector it references, and keeps its coverage reports for the run's merged one */
    private async runWithCoverage(projectRun: ProjectRun, run: vscode.TestRun, token: vscode.CancellationToken, status: TestRunStatus | undefined, coverage: CoverageRun, signal: AbortSignal): Promise<void> {
        const { project } = projectRun.state;
        let collector = this.collectorOf(project, coverage);
        // Not restored before this run's build: asked now
        if (collector === 'none' && !coverage.answers.has(project.projectPath)) {
            await this.offerCodeCoverage([projectRun.state], coverage);
            if (coverage.answers.get(project.projectPath) === 'added') {
                // Added after this run's build: built again with it; a failed build is reported as run() does (not run on the old build)
                let output = '';
                const target = this.targetOf(project.projectPath);
                const built = await this.deps.build(project.projectPath, target.configuration, text => { output += text; run.appendOutput(terminal(text)); }, project.targetFramework, signal, target.platform);
                if (token.isCancellationRequested) {
                    return;
                }
                if (!built) {
                    (projectRun.items ?? this.leaves(projectRun.state.item, [])).forEach(item => { run.errored(item, new vscode.TestMessage(buildFailure(output))); status?.result(item.id); });
                    return;
                }
                collector = this.collectorOf(project, coverage);
            }
        }
        const answer = coverage.answers.get(project.projectPath);
        if (answer === 'skip') {
            (projectRun.items ?? this.leaves(projectRun.state.item, [])).forEach(item => { run.skipped(item); status?.result(item.id); });
            return;
        }
        if (collector === 'none' || answer === 'without') {
            run.appendOutput(terminal(`${t('{0}: running without coverage.', path.basename(project.projectPath))}\n`));
            await this.runProjects([projectRun], run, token, false, status);
            return;
        }
        const directory = coverage.deps.directory();
        try {
            const attachments = await this.runProjects([projectRun], run, token, false, status, { collector, directory, signal });
            if (token.isCancellationRequested) {
                return;
            }
            // Microsoft's collector names its report in the run's answer, coverlet writes it to the results folder; a file found both ways counts once
            const files = [...new Set([...attachments, ...coverage.deps.findReports(directory)].map(file => path.normalize(file)))];
            const reports = files.flatMap(file => {
                const xml = coverage.deps.readFile(file);
                return xml === undefined ? [] : [parseCobertura(xml, fs.existsSync)];
            });
            if (reports.length === 0) {
                run.appendOutput(terminal(`${t('No coverage report was written for {0}.', path.basename(project.projectPath))}\n`));
            }
            coverage.reports.push(...reports);
        } finally {
            coverage.deps.removeDirectory(directory);
        }
    }

    /**
     * Runs the projects' tests (one Microsoft.Testing.Platform project, or VSTest projects sharing a vstest.console
     * session) and reports the results
     */
    private async runProjects(
        projects: readonly ProjectRun[],
        run: vscode.TestRun,
        token: vscode.CancellationToken,
        debug: boolean,
        status?: TestRunStatus,
        withCoverage?: ProjectCoverage
    ): Promise<string[]> {
        const byUid = new Map<string, vscode.TestItem>();
        const collect = (item: vscode.TestItem) => {
            const node = this.nodes.get(item);
            if (node) {
                byUid.set(node.uid, item);
            }
            item.children.forEach(collect);
        };
        projects.forEach(({ state }) => collect(state.item));

        /** Results of tests without an item, by uid (the last one of a test wins) */
        const unmatched = new Map<string, TestNode>();
        const report = (node: TestNode) => {
            const item = byUid.get(node.uid);
            const outcome = outcomeOf(node);
            if (!outcome) {
                return;
            }
            if (!item) {
                if (outcome.state !== 'started') {
                    unmatched.set(node.uid, node);
                }
                return;
            }
            const output = [node.standardOutput, node.standardError].filter(Boolean).join('\n');
            if (output) {
                run.appendOutput(terminal(`${output}\n`), undefined, item);
            }
            switch (outcome.state) {
                case 'started': run.started(item); break;
                case 'passed': run.passed(item, outcome.duration); status?.result(item.id, outcome.duration); break;
                case 'skipped': run.skipped(item); status?.result(item.id, 0); break;
                case 'failed':
                case 'errored': {
                    const row = rowName(this.nodes.get(item), node, item.label);
                    const failure = row ? `${row}: ${outcome.message}` : outcome.message;
                    const text = outcome.stackTrace ? `${failure}\n\n${outcome.stackTrace}` : failure;
                    const message = outcome.expected !== undefined
                        ? vscode.TestMessage.diff(text, outcome.expected, outcome.actual ?? '')
                        : new vscode.TestMessage(text);
                    if (item.uri && item.range) {
                        message.location = new vscode.Location(item.uri, item.range);
                    }
                    if (outcome.state === 'failed') {
                        run.failed(item, message, outcome.duration);
                    } else {
                        run.errored(item, message, outcome.duration);
                    }
                    status?.result(item.id, outcome.duration);
                    break;
                }
            }
        };
        /**
         * Errors the tests (a project when none of its tests are known) of the projects, or of `only` of them, the reason in the run
         * output too. A runtime the host did not find is the message in plain words, the host's output stays in the run output.
         */
        const fail = (error: unknown, only?: readonly ProjectRun[]) => {
            const text = error instanceof Error ? error.message : String(error);
            run.appendOutput(terminal(`${text}\n`));
            const message = new vscode.TestMessage(missingRuntimeMessage(text) ?? text);
            for (const { state, items } of only ?? projects) {
                const failed = items ?? this.leaves(state.item, []);
                (failed.length > 0 ? failed : [state.item]).forEach(item => { run.errored(item, message); status?.result(item.id); });
            }
        };

        // A VSTest session runs its projects together; its results come in batches, so its estimate is held back
        const vstest = !projects[0].state.project.testingPlatform;
        projects.forEach(() => status?.projectStarted(vstest));
        let attachments: string[] = [];
        try {
            if (withCoverage?.collector === 'coverlet.collector' || withCoverage?.collector === 'vstest') {
                await this.runVsTestCoverage(projects[0], run, report, fail, withCoverage);
            } else if (vstest) {
                await this.runVsTestProjects(projects, run, token, debug, report, fail);
            } else {
                const coverageArgs = withCoverage?.collector === 'codecoverage' || withCoverage?.collector === 'coverlet.mtp'
                    ? testingPlatformCoverageArgs(withCoverage.collector, withCoverage.directory) : [];
                attachments = await this.runTestingPlatformProject(projects[0], run, token, debug, report, fail, coverageArgs);
            }
        } finally {
            projects.forEach(() => status?.projectEnded(vstest));
        }

        if (unmatched.size === 0) {
            return attachments;
        }
        // Results of tests the tree doesn't have (discovered from another build, or not at all): discover again
        // so they get their items, and say so for any that still have none rather than dropping them
        if (!token.isCancellationRequested) {
            for (const { state } of projects) {
                const modified = this.deps.modified(state.project.targetPath);
                if (await this.discover(state) && modified !== undefined) {
                    state.discoveredAt = modified;
                }
            }
            byUid.clear();
            projects.forEach(({ state }) => collect(state.item));
        }
        const pending = [...unmatched.values()];
        unmatched.clear();
        pending.forEach(report);
        if (unmatched.size > 0) {
            const names = [...unmatched.values()].map(node => node['display-name']).join(', ');
            const of = projects.map(({ state }) => path.basename(state.project.projectPath)).join(', ');
            run.appendOutput(terminal(`${unmatched.size} result(s) of ${of} could not be matched to a test in the Testing view: ${names}\n`));
        }
        return attachments;
    }

    /**
     * Runs a VSTest project's tests with coverage as a team's script does: `dotnet test --collect` (coverlet's "XPlat Code Coverage"
     * or Microsoft's "Code Coverage") with the run settings file; the results come from its TRX file
     */
    private async runVsTestCoverage(
        { state, items }: ProjectRun,
        run: vscode.TestRun,
        report: (node: TestNode) => void,
        fail: (error: unknown) => void,
        withCoverage: ProjectCoverage
    ): Promise<void> {
        const coverageDeps = this.deps.coverage!;
        const project = state.project;
        // The tests' names: VSTest's test cases, or the type and method of a Microsoft.Testing.Platform app's tests (xUnit v3 run by dotnet test)
        const tests = (items ?? this.leaves(state.item, [])).map(item => {
            const node = this.nodes.get(item)!;
            return { node, name: this.vstestCases.get(state.item.id)?.get(node.uid)?.FullyQualifiedName ?? fullyQualifiedName(node) };
        });
        const trxFileName = 'results.trx';
        const args = vstestCoverageArgs({
            projectPath: project.projectPath,
            ...this.targetOf(project.projectPath),
            targetFramework: project.targetFramework,
            collector: withCoverage.collector === 'coverlet.collector' ? 'coverlet.collector' : 'vstest',
            settingsFile: project.runSettingsPath ?? coverageDeps.solutionRunSettings(),
            resultsDirectory: withCoverage.directory,
            trxFileName,
            filter: items ? vstestFilter(tests.map(test => test.name)) : undefined,
        });
        run.appendOutput(terminal(`> dotnet ${args.map(arg => /[\s;]/.test(arg) ? `"${arg}"` : arg).join(' ')}\n`));
        const code = await coverageDeps.dotnetTest(args, path.dirname(project.projectPath), text => run.appendOutput(terminal(text)), withCoverage.signal);
        if (withCoverage.signal.aborted) {
            return;
        }
        const trx = coverageDeps.readFile(path.join(withCoverage.directory, trxFileName));
        const results = trx === undefined ? [] : parseTrx(trx);
        if (results.length === 0) {
            fail(t('dotnet test ended with exit code {0} and reported no results.', String(code)));
            return;
        }
        // By VSTest's test case id, as in a normal run; else by the display name, else by the method's name, when only one test has it
        const uids = new Set(tests.map(test => test.node.uid));
        const unique = (key: (test: { node: TestNode; name: string }) => string) => {
            const found = new Map<string, string | undefined>();
            tests.forEach(test => found.set(key(test), found.has(key(test)) ? undefined : test.node.uid));
            return found;
        };
        const byDisplayName = unique(test => test.node['display-name']);
        const byName = unique(test => test.name);
        for (const { node, fullyQualifiedName: name } of results) {
            const uid = uids.has(node.uid) ? node.uid : byDisplayName.get(node['display-name']) ?? byName.get(name);
            report(uid ? { ...node, uid } : node);
        }
    }

    /** Runs or debugs the tests of a Microsoft.Testing.Platform project through its server mode */
    private async runTestingPlatformProject(
        { state, items }: ProjectRun,
        run: vscode.TestRun,
        token: vscode.CancellationToken,
        debug: boolean,
        report: (node: TestNode) => void,
        fail: (error: unknown) => void,
        coverageArgs: readonly string[] = []
    ): Promise<string[]> {
        const refusal = debug ? this.debugRefusal(state.project) : undefined;
        if (refusal) {
            fail(refusal);
            return [];
        }
        const settings = this.testingPlatformSettings(state.project, text => run.appendOutput(terminal(text)));
        let session: TestSession;
        try {
            session = await connectTestApp(args => this.deps.start(state.project, [...args, ...settings.args, ...coverageArgs], debug, settings.environment));
        } catch (error) {
            fail(error);
            return [];
        }
        const cancel = token.onCancellationRequested(() => void session.close());

        session.onLog((level, message) => {
            if (showsTestAppLog(Settings.testVerbosity(), level)) {
                run.appendOutput(terminal(message.endsWith('\n') ? message : `${message}\n`));
            }
        });
        session.onUpdate(nodes => nodes.forEach(report));

        let attachments: string[] = [];
        try {
            const tests = items?.map(item => this.nodes.get(item)!).map(node => ({ uid: node.uid, 'display-name': node['display-name'] }));
            attachments = await session.run(tests);
        } catch (error) {
            run.appendOutput(terminal(`${error instanceof Error ? error.message : error}\n`));
        } finally {
            cancel.dispose();
            await session.close();
        }
        return attachments;
    }

    /**
     * Runs or debugs (attaching to the test hosts) the tests of VSTest projects that share vstest.console and the
     * run settings file, in one vstest.console session
     */
    private async runVsTestProjects(
        projects: readonly ProjectRun[],
        run: vscode.TestRun,
        token: vscode.CancellationToken,
        debug: boolean,
        report: (node: TestNode) => void,
        fail: (error: unknown, only?: readonly ProjectRun[]) => void
    ): Promise<void> {
        const first = projects[0].state.project;
        const refusal = debug ? this.debugRefusal(first) : undefined;
        if (refusal) {
            fail(refusal);
            return;
        }
        let session: VsTestSession;
        try {
            session = await connectVsTest(port => this.deps.startVsTest(first, port));
        } catch (error) {
            fail(error);
            return;
        }
        const cancel = token.onCancellationRequested(() => void session.close());
        // A test host that did not start: its project's tests get the reason (a missing runtime) rather than no result
        const missingRuntimes: string[] = [];
        session.onLog(message => {
            if (findMissingRuntime(message)) {
                missingRuntimes.push(message);
            } else {
                run.appendOutput(terminal(`${message}\n`));
            }
        });

        // The projects with results: an older host that names no app (or an app in no project's folder) fails only the others
        const reported = new Set<ProjectRun>();
        try {
            // VSTest takes either whole assemblies or test cases: once a project runs only some tests, all go as test cases
            const testCases = projects.some(({ items }) => items)
                ? projects.flatMap(({ state, items }) => (items ?? this.leaves(state.item, [])).flatMap(item => this.vstestCases.get(state.item.id)?.get(this.nodes.get(item)!.uid) ?? []))
                : undefined;
            const runSettings = this.vstestSettings(first, text => run.appendOutput(terminal(text)));
            await session.run(
                { ...(testCases ? { testCases } : { sources: projects.map(({ state }) => state.project.targetPath) }), runSettings },
                results => results.map(vstestResultNode).forEach(node => {
                    projects.filter(({ state }) => this.vstestCases.get(state.item.id)?.has(node.uid)).forEach(project => reported.add(project));
                    report(node);
                }),
                debug ? async processId => {
                    // How long the attach took and its answer (#68): VSTest runs the tests as soon as it hears it
                    const started = Date.now();
                    const attached = await this.deps.attachDebugger(first, processId);
                    log.info(`Attach to test host ${processId}: VSTest told ${attached ? 'attached' : 'not attached'} after ${Date.now() - started} ms`);
                    return attached;
                } : undefined
            );
        } catch (error) {
            run.appendOutput(terminal(`${error instanceof Error ? error.message : error}\n`));
        } finally {
            cancel.dispose();
            await session.close();
        }
        // The host names the app it started (testhost.dll in the project's output folder): the projects built there get the message
        for (const message of new Set(missingRuntimes)) {
            const app = findMissingRuntime(message)?.app;
            const affected = app ? projects.filter(({ state }) => this.pathKey(path.dirname(state.project.targetPath)) === this.pathKey(path.dirname(app))) : [];
            const silent = projects.filter(project => !reported.has(project));
            if (affected.length > 0 || silent.length > 0) {
                fail(message, affected.length > 0 ? affected : silent);
            } else {
                // Every project has results: the message stays in the run output
                run.appendOutput(terminal(`${message}\n`));
            }
        }
    }

    /**
     * Why the project's tests can't be debugged here, or undefined when they can: .NET Framework tests run under Mono outside
     * Windows, where no C# debugger attaches; on Windows they need the `clr` debug type, which only Microsoft's C# extension has
     */
    private debugRefusal(project: TestProject): string | undefined {
        const type = testDebugType(project, this.deps.platform());
        if (!type) {
            return monoDebugUnsupported();
        }
        return type === 'clr' && this.deps.clrDebugger && !this.deps.clrDebugger() ? clrDebuggerMissing() : undefined;
    }

    /** The project's run settings file, or undefined when it has none or it can't be read (said in the output) */
    private runSettingsContent(project: TestProject, output?: (text: string) => void): string | undefined {
        if (!project.runSettingsPath) {
            return undefined;
        }
        const content = this.deps.readRunSettings(project.runSettingsPath);
        if (content === undefined) {
            this.warn(`The run settings file ${project.runSettingsPath} (RunSettingsFilePath of ${path.basename(project.projectPath)}) can't be read; running without it.\n`, output);
        }
        return content;
    }

    private warn(problem: string, output?: (text: string) => void): void {
        log.warn(problem.trimEnd());
        output?.(problem);
    }

    /** What VSTest gets: the project's run settings without data collectors and loggers; undefined for the default */
    private vstestSettings(project: TestProject, output?: (text: string) => void): string | undefined {
        const content = this.runSettingsContent(project, output);
        const settings = content === undefined ? undefined : vstestRunSettings(content);
        if (content !== undefined && settings === undefined) {
            this.warn(`${project.runSettingsPath} is not a run settings file (<RunSettings>); running without it.\n`, output);
        }
        return settings;
    }

    /**
     * What a Microsoft.Testing.Platform app gets: `--settings` with the project's run settings when the app has the
     * VSTest bridge (MSTest, NUnit runner; xUnit v3 and TUnit don't read run settings and would refuse the option),
     * and the file's environment variables (in the file they make the app restart as a test host that can't connect)
     */
    private testingPlatformSettings(project: TestProject, output?: (text: string) => void): { args: string[]; environment: Readonly<Record<string, string>> } {
        const none = { args: [], environment: {} };
        if (!project.runSettingsPath || !this.deps.hasVsTestBridge(project.targetPath)) {
            return none;
        }
        const content = this.runSettingsContent(project, output);
        const settings = content === undefined ? undefined : testingPlatformRunSettings(content);
        if (!settings) {
            if (content !== undefined) {
                this.warn(`${project.runSettingsPath} is not a run settings file (<RunSettings>); running without it.\n`, output);
            }
            return none;
        }
        return { args: ['--settings', this.deps.writeRunSettings(settings.settings)], environment: settings.environment };
    }

    dispose(): void {
        this.disposables.forEach(disposable => disposable.dispose());
    }
}
