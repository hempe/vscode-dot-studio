// Event wiring, open views: a view that shows project or solution data follows its changes while it is open (a project file edited
// by hand, a pull, Directory.Packages.props): an open Consolidate tab kept its old list after the projects were read again (#216).
//
// Every view of src/webview/providers is listed: one that shows such data names the events it follows (checked in its source; the
// behaviour behind them has the tests named), one that does not says why. A new view fails here until it is listed.
import { describe, expect, it } from 'vitest';

import * as fs from 'fs';
import * as path from 'path';

const PROVIDERS = path.resolve(__dirname, '../../../webview/providers');

interface Follows {
    /** What the view shows that changes with the projects or the solution */
    shows: string;
    /** Subscriptions its source has (each a piece of code) */
    follows: string[];
    /** Where the behaviour is tested */
    tests: string;
}

const FOLLOWING: Record<string, Follows> = {
    'SolutionWebviewProvider.ts': {
        shows: 'the solution, its projects and files, error marks',
        // A project fires onDidChange for its file and open folders; the solution forwards it; file watchers: src/activation/watchers.ts
        follows: ['solution.onDidChange(', '_diagnostics.onDidChange('],
        tests: 'wiring/watchedFiles.test.ts, core/Project.fileReplaced.test.ts, core/Solution.fileReplaced.test.ts',
    },
    'NuGetCustomEditorProvider.ts': {
        shows: 'installed packages, updates, consolidation per project (#216)',
        // A project file changed: the project is evaluated again (Project.reevaluateItemsIfProjectFileChanged), then the open managers ask again
        follows: ['ProjectItemsService.instance.onDidEvaluate('],
        tests: 'NuGetCustomEditorProvider.test.ts ("an evaluation with new package versions refreshes the open editors")',
    },
    'ProjectPropertiesPanel.ts': {
        shows: 'the properties of a project, its launch profiles, values from Directory.Build.props',
        follows: ['this.watch(projectPath', 'this.watch(this.service.launchSettingsPath', 'watchOrigins()', 'onDidSaveTextDocument(', 'onDidChangeTextDocument('],
        tests: 'ProjectPropertiesPanel.test.ts',
    },
    'FilePropertiesPanel.ts': {
        shows: "a file's build action and properties, from its project file",
        follows: ['createFileSystemWatcher(', 'onDidSaveTextDocument(', 'onDidChangeTextDocument(', 'followActiveSolution('],
        tests: 'FilePropertiesPanel.test.ts',
    },
    'StartupProjectsPanel.ts': {
        shows: "the solution's projects, their launch profiles, the startup profiles",
        follows: ['solution.onDidChange(', "createFileSystemWatcher('**/Properties/launchSettings.json')", 'followActiveSolution('],
        tests: 'StartupProjectsPanel.test.ts',
    },
    'ConfigurationManagerPanel.ts': {
        shows: "the solution's configurations and its projects'",
        follows: ['solution.onDidChange(', 'followActiveSolution('],
        tests: 'ConfigurationManagerPanel.test.ts',
    },
    'DotnetToolsPanel.ts': {
        shows: "the solution's local .NET tools (dotnet-tools.json)",
        follows: ["createFileSystemWatcher('**/dotnet-tools.json')", 'onDidChangeActiveSolution('],
        tests: 'DotnetToolsPanel.test.ts',
    },
    'EditorConfigEditorProvider.ts': {
        shows: 'the .editorconfig files that apply',
        follows: ["createFileSystemWatcher('**/.editorconfig')", 'onDidChangeTextDocument('],
        tests: 'EditorConfigEditorProvider.test.ts',
    },
    'ResxEditorProvider.ts': {
        shows: "the folder's .resx files (cultures)",
        follows: ['createFileSystemWatcher(', 'onDidSaveTextDocument('],
        tests: 'ResxEditorProvider.test.ts',
    },
    'PublishPanel.ts': {
        shows: "a project's publish profiles (Properties/PublishProfiles/*.pubxml, .pubxml.user); closes when the project leaves the solution or its file stayed deleted",
        follows: ["'Properties/PublishProfiles/*.{pubxml,pubxml.user}'", 'createFileSystemWatcher(', 'solution.onDidChange(', 'followActiveSolution('],
        tests: 'PublishPanel.test.ts ("follows the publish profiles on disk", "follows its project"), publish-view/App.test.tsx ("profiles changed on disk")',
    },
    'ErrorListViewProvider.ts': {
        shows: "the solution's errors and warnings",
        follows: ['_diagnostics.onDidChange('],
        tests: 'ErrorListViewProvider.test.ts',
    },
    'ExceptionSettingsPanel.ts': {
        shows: 'the exception settings (not project data)',
        follows: ['.onDidChange('],
        tests: 'ExceptionSettingsPanel.test.ts',
    },
    'OptionsPanel.ts': {
        shows: "the extension's settings",
        follows: ['onDidChangeConfiguration('],
        tests: 'wiring/settingsReachOpenViews.test.ts',
    },
};

/** Views that read once: dialogs in Visual Studio (modal there), whose answer is the next step; and files that are no view */
const NOT_FOLLOWING: Record<string, string> = {
    'EfFormPanel.ts': 'a dialog (Entity Framework commands)',
    'OpenApiReferencePanel.ts': 'a dialog (Add OpenAPI reference)',
    'RefactoringPanel.ts': 'a dialog (a refactoring\'s options)',
    'ReverseEngineerPanel.ts': 'a dialog (reverse engineer a database)',
    'ScaffoldWizardPanel.ts': 'a dialog (Add Scaffolded Item)',
    'ServiceReferenceConfigPanel.ts': 'a dialog (a service reference\'s options)',
    'TemplateWizardPanel.ts': 'a dialog (New Project)',
    'UnusedReferencesPanel.ts': 'a dialog (Remove Unused References)',
    'nativeContextMenu.ts': 'no view: the context menu commands',
    'nugetEditorUri.ts': 'no view: the NuGet editor\'s URIs',
    'panelHost.ts': 'no view: the helper behind the panels (followActiveSolution)',
    'post.ts': 'no view: posting to a webview',
};

describe('open views follow the projects and the solution', () => {
    it('every file of src/webview/providers is listed', () => {
        const files = fs.readdirSync(PROVIDERS, { withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith('.ts')).map(entry => entry.name).sort();
        expect([...Object.keys(FOLLOWING), ...Object.keys(NOT_FOLLOWING)].sort()).toEqual(files);
    });

    it.each(Object.entries(FOLLOWING))('%s follows what it shows', (file, { follows }) => {
        const text = fs.readFileSync(path.join(PROVIDERS, file), 'utf8');
        expect(follows.filter(piece => !text.includes(piece))).toEqual([]);
    });

    it('followActiveSolution follows another solution opened (Open Solution) and the one closed', () => {
        const text = fs.readFileSync(path.join(PROVIDERS, 'panelHost.ts'), 'utf8');
        expect(text).toContain('onDidChangeActiveSolution(');
    });
});
