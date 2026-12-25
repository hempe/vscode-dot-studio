import * as vscode from 'vscode';
import type { FileNestingMode } from '../solution/fileNesting';
import type { TestVerbosity } from '../testing/testVerbosity';

/** The default of `shinobi.tests.coverageReports`: where `dotnet test --collect "XPlat Code Coverage" --results-directory ./TestResults` writes */
export const COVERAGE_REPORTS_DEFAULT = '**/TestResults/**/coverage.cobertura.xml';

/** This extension's settings (package.json `contributes.configuration`, documented in docs/settings.md) */
export const Settings = {
    /** Where a started project's console input and output go: the integrated terminal, a console window of its own, or the Debug Console */
    debugConsole: () => {
        const value = vscode.workspace.getConfiguration('shinobi.debug').get<string>('console', 'integratedTerminal');
        return value === 'externalTerminal' || value === 'internalConsole' ? value : 'integratedTerminal';
    },
    /** Start Without Debugging (Ctrl+F5) runs under dotnet watch: Visual Studio's Hot Reload without the debugger (#98) */
    hotReloadOnStartWithoutDebugging: () => vscode.workspace.getConfiguration('shinobi.debug').get<boolean>('hotReloadOnStartWithoutDebugging', false),
    /** Visual Studio's File Nesting button: off, default or web */
    fileNesting: () => vscode.workspace.getConfiguration('shinobi.solutionExplorer').get<FileNestingMode>('fileNesting', 'default'),
    /** Visual Studio's "Track Active Item in Solution Explorer" */
    trackActiveItem: () => vscode.workspace.getConfiguration('shinobi.solutionExplorer').get<boolean>('trackActiveItem', false),
    /** Visual Studio's "Preview Selected Items": the focused file shows in the preview tab */
    previewSelectedItems: () => vscode.workspace.getConfiguration('shinobi.solutionExplorer').get<boolean>('previewSelectedItems', true),
    /** A solution or project file opened in a window without a folder reopens the window on its folder (#103) */
    openFolderOfFile: () => vscode.workspace.getConfiguration('shinobi.solution').get<boolean>('openFolderOfFile', true),
    /** How many solutions and projects File > Recent Projects and Solutions lists (Visual Studio's "Items shown in recently used lists"); 0: none */
    recentCount: () => Math.max(0, Math.floor(vscode.workspace.getConfiguration('shinobi.solution').get<number>('recentCount', 10))),
    /** Offer to convert a .sln to .slnx when it opens */
    offerSlnxConversion: () => vscode.workspace.getConfiguration('shinobi.solution').get<boolean>('offerSlnxConversion', true),
    /** Offer to move a solution-level .nuget/NuGet.Config to nuget.config, where dotnet reads it, when the solution opens */
    offerNugetConfigMove: () => vscode.workspace.getConfiguration('shinobi.solution').get<boolean>('offerNugetConfigMove', true),
    /** Offer to change nuget.org's old address (V2) in a solution's NuGet.Config to the V3 service index */
    offerNuGetV3Migration: () => vscode.workspace.getConfiguration('shinobi.nuget').get<boolean>('offerV3Migration', true),
    /** Visual Studio's build options: parallel project builds (undefined: MSBuild's default) and MSBuild node reuse */
    buildOptions: () => {
        const build = vscode.workspace.getConfiguration('shinobi.build');
        const count = build.get<number | null>('maxCpuCount', null);
        return { maxCpuCount: count ?? undefined, reuseNodes: build.get<boolean>('reuseNodes', true) };
    },
    /** Visual Studio's fast up-to-date check: F5 and Build skip `dotnet build` while nothing it reads changed since its last success (#162) */
    fastUpToDateCheck: () => vscode.workspace.getConfiguration('shinobi.build').get<boolean>('fastUpToDateCheck', true),
    /** Builds write the source generators' output (Dependencies > Analyzers) */
    emitGeneratedFiles: () => vscode.workspace.getConfiguration('shinobi.build').get<boolean>('emitGeneratedFiles', true),
    /** Discover tests again after every build */
    discoverTestsAfterBuild: () => vscode.workspace.getConfiguration('shinobi.tests').get<boolean>('discoverAfterBuild', true),
    /** How much test runs write: the build's MSBuild verbosity and the test app's log levels */
    testVerbosity: () => vscode.workspace.getConfiguration('shinobi.tests').get<TestVerbosity>('verbosity', 'minimal'),
    /** Cobertura files a coverage script writes (glob), shown in the coverage view when they appear; empty: none */
    coverageReports: () => vscode.workspace.getConfiguration('shinobi.tests').get<string>('coverageReports', COVERAGE_REPORTS_DEFAULT).trim(),
    /** The NuGet manager starts with "Include prerelease" checked */
    /** The NuGet manager manages package sources like Visual Studio (Sources tab) and follows Package Source Mapping */
    nugetPackageSources: () => vscode.workspace.getConfiguration('shinobi.nuget').get<boolean>('packageSources', false),
    /** Dependencies > Packages notes newer versions (asks the package sources when Packages opens) */
    nugetCheckForUpdates: () => vscode.workspace.getConfiguration('shinobi.nuget').get<boolean>('checkForUpdates', true),
    nugetIncludePrerelease: () => vscode.workspace.getConfiguration('shinobi.nuget').get<boolean>('includePrerelease', false),
};
