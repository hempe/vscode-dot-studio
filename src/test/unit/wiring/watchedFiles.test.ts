// Event wiring, files: every kind of file the extension watches reaches its handler on a creation, a change and a deletion, and the
// skip rules (leftovers by extension, tooling folders) swallow none of them. A watcher filter that skipped every `.user` file hid the
// changes of `.slnLaunch.user` from the startup profiles for two months.
//
// The inventory lists every file watcher of the extension: a new one fails here until it is listed (with the files it is for), so
// it gets a row in the tables below.
const mockWatchers: { pattern: string | { base: string; pattern: string }; listeners: Record<string, ((uri: unknown) => unknown)[]> }[] = [];
vi.mock('vscode', () => {
    const createFileSystemWatcher = (pattern: string | { base: string; pattern: string }) => {
        const watcher = { pattern, listeners: { created: [], changed: [], deleted: [] } as Record<string, ((uri: unknown) => unknown)[]> };
        mockWatchers.push(watcher);
        const on = (name: string) => (listener: (uri: unknown) => unknown, thisArg?: unknown, disposables?: unknown[]) => {
            watcher.listeners[name].push(thisArg ? listener.bind(thisArg) : listener);
            const disposable = { dispose: () => undefined };
            disposables?.push(disposable);
            return disposable;
        };
        return { onDidCreate: on('created'), onDidChange: on('changed'), onDidDelete: on('deleted'), dispose: () => undefined };
    };
    return {
        workspace: { createFileSystemWatcher, getConfiguration: () => ({ get: (_key: string, fallback?: unknown) => fallback }) },
        window: { createOutputChannel: () => ({ appendLine: () => undefined, dispose: () => undefined, onDidChangeLogLevel: () => ({ dispose: () => undefined }) }) },
        RelativePattern: class { constructor(readonly base: string | { fsPath: string }, readonly pattern: string) { } },
        Uri: { file: (fsPath: string) => ({ fsPath }) },
        LogLevel: { Off: 0, Trace: 1, Debug: 2, Info: 3, Warning: 4, Error: 5 },
    };
});
const mockRefreshFeedSecrets = vi.fn();
vi.mock('../../../services/nuget/feedSecrets', () => ({ FeedSecrets: { refresh: () => mockRefreshFeedSecrets(), init: async () => ({ dispose: () => undefined }) } }));
vi.mock('../../../services/nuget/nugetCaches', () => ({ onNuGetCachesInvalidated: () => () => undefined }));
vi.mock('../../../services/nuget/nugetCredentials', () => ({ userConfigDir: () => '/home/me/.nuget/NuGet' }));
vi.mock('../../../services/nuget/feedAuth', () => ({ configStartDir: () => '/repo', setFeedSources: () => undefined }));
vi.mock('../../../services/solution/solutionService', () => ({
    SolutionService: { onDidChangeActiveSolution: () => ({ dispose: () => undefined }), getActiveSolution: () => undefined },
}));

import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as fs from 'fs';
import * as path from 'path';
import { minimatch } from 'minimatch';
import { registerWatchers, WatcherDeps } from '../../../activation/watchers';
import { registerFeedSecrets } from '../../../activation/nuget';
import { isExcluded, isExcludedProjectFile } from '../../../core/constants';
import type { FileChange } from '../../../services/shared/watchFiles';

const ROOT = path.resolve(__dirname, '../../../..');
const CHANGES: FileChange[] = ['created', 'changed', 'deleted'];

/** A glob of VS Code (a string, or a folder and a pattern) as minimatch reads it: `**` crosses dot folders (.vscode, .nuget) too */
function matches(pattern: string | { base: string | { fsPath: string }; pattern: string }, file: string): boolean {
    if (typeof pattern === 'string') {
        return minimatch(file, pattern, { dot: true });
    }
    const base = typeof pattern.base === 'string' ? pattern.base : pattern.base.fsPath;
    const relative = path.posix.relative(base, file);
    return !relative.startsWith('..') && minimatch(relative, pattern.pattern, { dot: true });
}

/** The watchers whose glob the file matches */
const watchersOf = (file: string) => mockWatchers.filter(watcher => matches(watcher.pattern, file));

/** Fires the event on every watcher whose glob matches the file, and waits for the handlers */
async function fire(file: string, change: FileChange): Promise<number> {
    const hit = watchersOf(file);
    await Promise.all(hit.flatMap(watcher => watcher.listeners[change].map(listener => listener({ fsPath: file }))));
    // startupProfilesChanged(...).then(refreshTree) and the like
    await new Promise(resolve => setTimeout(resolve, 0));
    return hit.length;
}

beforeEach(() => {
    mockWatchers.length = 0;
    vi.clearAllMocks();
});

describe('the inventory: every file watcher of the extension is listed', () => {
    // Source file → the files its watchers are for (the tables below or their own tests cover each)
    const WATCHERS: Record<string, { count: number; files: string }> = {
        'src/activation/watchers.ts': { count: 5, files: 'solution, project, launchSettings.json, Directory.*.props/targets, launch.json/tasks.json: "the activation watchers"' },
        'src/activation/nuget.ts': { count: 2, files: 'NuGet.Config in the workspace and the user\'s: "the feed tokens"' },
        'src/services/shared/watchFiles.ts': { count: 1, files: 'the helper of src/activation/watchers.ts' },
        'src/core/Project.ts': { count: 3, files: 'the project file, obj/project.assets.json, the open folders: "a project\'s folders"' },
        'src/core/Solution.ts': { count: 1, files: 'the solution file (Solution.fileReplaced.test.ts)' },
        'src/services/nuget/centralPackageWatchers.ts': { count: 1, files: 'the files central package versions come from (centralPackageWatch.test.ts)' },
        'src/services/code/editorConfigHint.ts': { count: 1, files: '.editorconfig created' },
        'src/services/diagnostics/diagnosticsService.ts': { count: 1, files: 'C# and F# files deleted (their diagnostics go)' },
        'src/services/shared/languageServerNewFiles.ts': { count: 1, files: 'new C#, Razor files for the language server' },
        'src/features/endpoints/endpointsFeature.ts': { count: 1, files: 'C# files and projects for the endpoints' },
        'src/services/testing/codeCoverage/coverageView.ts': { count: 3, files: 'source files, coverage reports, their folders' },
        'src/webview/providers/DotnetToolsPanel.ts': { count: 1, files: 'dotnet-tools.json' },
        'src/webview/providers/EditorConfigEditorProvider.ts': { count: 1, files: '.editorconfig' },
        'src/webview/providers/FilePropertiesPanel.ts': { count: 1, files: "the file's project file" },
        'src/webview/providers/PublishPanel.ts': { count: 1, files: 'Properties/PublishProfiles/*.pubxml and .pubxml.user' },
        'src/webview/providers/ProjectPropertiesPanel.ts': { count: 1, files: 'the project file, launchSettings.json, Directory.Build.props/targets' },
        'src/webview/providers/StartupProjectsPanel.ts': { count: 2, files: '.slnLaunch, .slnLaunch.user and the projects\' launchSettings.json' },
        'src/webview/providers/ResxEditorProvider.ts': { count: 1, files: 'the .resx files of the folder' },
    };

    it('each file watcher (createFileSystemWatcher, watchFiles) is in the table', () => {
        const found: Record<string, number> = {};
        for (const file of sourceFiles(path.join(ROOT, 'src'))) {
            const text = fs.readFileSync(file, 'utf8');
            const count = (text.match(/createFileSystemWatcher\(/g) ?? []).length
                + (text.match(/(?<!function )\bwatchFiles\(/g) ?? []).length;
            if (count > 0) {
                found[path.relative(ROOT, file).split(path.sep).join('/')] = count;
            }
        }
        expect(found).toEqual(Object.fromEntries(Object.entries(WATCHERS).map(([file, { count }]) => [file, count])));
    });
});

describe('the activation watchers: each file kind reaches its handler, created, changed and deleted', () => {
    function fakeDeps(): WatcherDeps & Record<string, Mock> {
        return {
            rootOf: vi.fn(() => '/repo'),
            refreshTree: vi.fn(),
            refreshStatusBar: vi.fn(),
            updateDotnetContext: vi.fn(async () => undefined),
            solutionFileChanged: vi.fn(),
            testProjectFilesChanged: vi.fn(),
            startupProfilesChanged: vi.fn(async () => true),
            startup: vi.fn(() => ({ projectPath: '/repo/Web/Web.csproj', profileCompound: false })),
            invalidateStartup: vi.fn(async () => undefined),
            startupFilesChanged: vi.fn(),
            isOwnWrite: vi.fn(() => false),
            reevaluateProjectsUsing: vi.fn(async () => undefined),
            reevaluateAllProjects: vi.fn(async () => undefined),
        } as unknown as WatcherDeps & Record<string, Mock>;
    }

    // File → what has to hear of it. Folders the skip rules know (build, packages) hold real project files (Nuke's build/_build.csproj)
    const FILES: [string, (keyof WatcherDeps)[]][] = [
        ['/repo/App.sln', ['solutionFileChanged', 'testProjectFilesChanged']],
        ['/repo/App.SLN', ['solutionFileChanged']],
        ['/repo/App.slnx', ['solutionFileChanged']],
        ['/repo/App.slnf', ['solutionFileChanged']],
        ['/repo/App.slnLaunch', ['startupProfilesChanged', 'refreshTree']],
        ['/repo/App.slnLaunch.user', ['startupProfilesChanged', 'refreshTree']],
        ['/repo/Web/Web.csproj', ['solutionFileChanged', 'testProjectFilesChanged']],
        ['/repo/Legacy/Legacy.vbproj', ['solutionFileChanged']],
        ['/repo/Calc/Calc.fsproj', ['solutionFileChanged']],
        ['/repo/Db/Db.sqlproj', ['solutionFileChanged']],
        ['/repo/client/client.esproj', ['solutionFileChanged']],
        ['/repo/Web/Web.CSPROJ', ['solutionFileChanged']],
        ['/repo/build/_build.csproj', ['solutionFileChanged']],
        ['/repo/packages/Lib/Lib.csproj', ['solutionFileChanged']],
        ['/repo/coverage/Cov/Cov.csproj', ['solutionFileChanged']],
        ['/repo/Web/Properties/launchSettings.json', ['invalidateStartup', 'refreshTree', 'refreshStatusBar']],
        ['/repo/Api/Properties/launchSettings.json', ['refreshTree', 'refreshStatusBar']],
        ['/repo/Directory.Build.props', ['testProjectFilesChanged', 'reevaluateAllProjects']],
        ['/repo/src/Directory.Build.targets', ['testProjectFilesChanged', 'reevaluateAllProjects']],
        ['/repo/Directory.Packages.props', ['testProjectFilesChanged', 'reevaluateProjectsUsing']],
        ['/repo/.vscode/launch.json', ['startupFilesChanged']],
        ['/repo/.vscode/tasks.json', ['startupFilesChanged']],
    ];
    const rows = FILES.flatMap(([file, handlers]) => CHANGES.map(change => [file, change, handlers] as const));

    it.each(rows)('%s %s: %o', async (file, change, handlers) => {
        const deps = fakeDeps();
        registerWatchers([], deps);
        expect(await fire(file, change)).toBe(1);
        for (const handler of handlers) {
            expect(deps[handler], handler).toHaveBeenCalled();
        }
    });

    it.each(FILES.map(([file]) => file).filter(file => !/\.vscode/.test(file)))('the skip rule of the activation watchers keeps %s', file => {
        // the startup profiles are taken before the rule (a .user file); every other kind has to pass it
        if (!/\.slnLaunch/.test(file)) {
            expect(isExcludedProjectFile(file, '/repo')).toBe(false);
        }
    });

    it.each(['/repo/Web/obj/Web.csproj.nuget.g.props', '/repo/Web/Web.csproj.user', '/repo/App.sln.user', '/repo/Web/bin/Debug/Web.csproj'])(
        'leftovers and build output do not reach the tree: %s', async file => {
            const deps = fakeDeps();
            registerWatchers([], deps);
            for (const change of CHANGES) {
                await fire(file, change);
            }
            expect(deps.solutionFileChanged).not.toHaveBeenCalled();
            expect(deps.reevaluateAllProjects).not.toHaveBeenCalled();
            expect(deps.startupProfilesChanged).not.toHaveBeenCalled();
        });
});

describe('the feed tokens: every NuGet.Config (any case, any folder, the user\'s) refreshes them, created, changed and deleted', () => {
    const context = () => ({
        secrets: {}, environmentVariableCollection: {}, subscriptions: [] as { dispose(): unknown }[],
    }) as never;
    const FILES = ['/repo/nuget.config', '/repo/NuGet.Config', '/repo/NUGET.CONFIG', '/repo/src/Web/nuget.config', '/repo/.nuget/NuGet.Config',
        '/home/me/.nuget/NuGet/NuGet.Config'];
    const rows = FILES.flatMap(file => CHANGES.map(change => [file, change] as const));

    it.each(rows)('%s %s', async (file, change) => {
        registerFeedSecrets(context());
        expect(await fire(file, change)).toBeGreaterThan(0);
        expect(mockRefreshFeedSecrets).toHaveBeenCalled();
    });

    it('another .config file does not', async () => {
        registerFeedSecrets(context());
        await fire('/repo/Web/web.config', 'changed');
        await fire('/repo/App.config', 'changed');
        expect(mockRefreshFeedSecrets).not.toHaveBeenCalled();
    });
});

describe('the workspace-wide watchers of other files: their globs match every name the files have', () => {
    // Glob (as in the source) → files it has to see
    const GLOBS: [string, string, string[]][] = [
        ['src/webview/providers/DotnetToolsPanel.ts', '**/dotnet-tools.json', ['/repo/.config/dotnet-tools.json', '/repo/dotnet-tools.json']],
        ['src/webview/providers/EditorConfigEditorProvider.ts', '**/.editorconfig', ['/repo/.editorconfig', '/repo/src/Web/.editorconfig']],
        ['src/services/code/editorConfigHint.ts', '**/.editorconfig', ['/repo/.editorconfig']],
        ['src/services/diagnostics/diagnosticsService.ts', '**/*.{cs,fs,fsi}', ['/repo/Web/Program.cs', '/repo/Calc/Lib.fs', '/repo/Calc/Lib.fsi']],
        ['src/services/shared/languageServerNewFiles.ts', '**/*.{cs,cshtml,razor}', ['/repo/Web/Program.cs', '/repo/Web/Pages/Index.cshtml', '/repo/Web/App.razor']],
        ['src/features/endpoints/endpointsFeature.ts', '**/*.{cs,csproj}', ['/repo/Web/Program.cs', '/repo/Web/Web.csproj']],
    ];

    it.each(GLOBS)('%s: %s', (file, glob, samples) => {
        expect(fs.readFileSync(path.join(ROOT, file), 'utf8')).toContain(`'${glob}'`);
        for (const sample of samples) {
            expect(matches(glob, sample), sample).toBe(true);
        }
    });
});

describe("a project's folders: the skip rule of its watchers keeps the files the tree shows", () => {
    // The tree lists every file of an open folder (Project.ts, the folder listing): a creation or deletion its watcher skips leaves the
    // tree wrong until something else reads the folder again
    const SHOWN = ['Program.cs', 'appsettings.json', 'appsettings.Development.json', 'README.md', 'Dockerfile', '.editorconfig', 'Web.csproj',
        'Properties/launchSettings.json', 'wwwroot/css/site.css', 'Pages/Index.cshtml', 'Resources/Strings.resx', 'Migrations/20240101_Init.cs'];
    it.each(SHOWN)('%s', file => {
        expect(isExcluded(path.join('/repo/Web', file), '/repo/Web')).toBe(false);
    });

    // Found by this table (#229): files the tree shows whose creation and deletion the project's watchers skip, by their extension
    // (SKIP_FILE_EXTENSIONS) or their folder (SKIP_DIRECTORIES: build, packages, coverage show when the project includes files from
    // them): a new notes.log shows only after the folder is read again, a deleted one stays. Visual Studio shows them (SDK projects
    // include every file of the folder). Not fixed here: following them means an MSBuild evaluation for every new file, editors'
    // temporary files included.
    const SKIPPED_BUT_SHOWN = ['notes.log', 'backup.bak', 'data.cache', 'native.dll', 'tool.exe', 'Web.pdb', 'scratch.tmp', 'scratch.temp', 'Web.csproj.user',
        'build/Build.cs', 'packages/readme.txt', 'coverage/notes.md'];
    it.fails.each(SKIPPED_BUT_SHOWN)('%s (known issue #229)', file => {
        expect(isExcluded(path.join('/repo/Web', file), '/repo/Web')).toBe(false);
    });

    it.each(['bin/Debug/net8.0/Web.dll', 'obj/project.assets.json', 'node_modules/x/index.js', '.vs/cache.json'])('build output and tooling stay out: %s', file => {
        expect(isExcluded(path.join('/repo/Web', file), '/repo/Web')).toBe(true);
    });
});

function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === 'test' || entry.name === 'node_modules' || entry.name === '__fixtures__' ? [] : sourceFiles(full);
        }
        return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [full] : [];
    });
}
