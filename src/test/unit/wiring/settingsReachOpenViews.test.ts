// Event wiring, settings: every `shinobi.*` setting an open view shows (the Solution Explorer, the Error List, the status bar, the NuGet
// manager, an editor's decorations, the Startup configuration F5 runs) has a listener that tells that view when the setting changes
// (onDidChangeConfiguration). A setting read only when the view opens shows its old value until the view is opened again: an open
// NuGet manager kept the old includePrerelease and packageSources (#225), the tree kept its "4.3.0 available" notes after
// checkForUpdates was turned off, and F5 built with the old emitGeneratedFiles.
//
// The tables classify every setting of package.json: shown by an open view (then the listener is checked), or read each time it is
// used (then why). A new setting fails here until it is classified.
import { describe, expect, it } from 'vitest';

import * as fs from 'fs';
import * as path from 'path';
import { STARTUP_SETTINGS } from '../../../activation/startup';

const ROOT = path.resolve(__dirname, '../../../..');
const source = (file: string) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** How an open view hears of a change: the file that listens, and a helper it calls instead of naming the setting (if so) */
interface Listener {
    /** What shows the setting */
    view: string;
    /** The file with the onDidChangeConfiguration listener */
    file: string;
    /** A helper of another file that tests the event (its own sections are checked in "the helpers") */
    via?: string;
}

/** Settings an open view shows: a change has to reach it */
const SHOWN_BY_OPEN_VIEW: Record<string, Listener[]> = {
    'shinobi.solutionExplorer.location': [{ view: 'Solution Explorer (sidebar or secondary sidebar)', file: 'src/activation/solutionExplorerLocation.ts' }],
    'shinobi.solutionExplorer.fileNesting': [{ view: 'Solution Explorer (the nested files)', file: 'src/extension.ts' }],
    'shinobi.solutionExplorer.previewSelectedItems': [{ view: "Solution Explorer (the toolbar's toggle)", file: 'src/extension.ts' }],
    'shinobi.diagnostics.showErrors': severityFilter(),
    'shinobi.diagnostics.showWarnings': severityFilter(),
    'shinobi.diagnostics.showInfos': severityFilter(),
    'shinobi.solutionExplorer.diagnostics.showInfos': severityFilter(),
    'shinobi.errorList.statusBar': [{ view: "the Error List's status bar item", file: 'src/services/diagnostics/errorListStatusBar.ts' }],
    'shinobi.debug.inlineValues': [{ view: 'the editor while debugging (inline values)', file: 'src/services/debug/inlineValues/inlineValuesProvider.ts' }],
    'shinobi.tests.coverageReports': [{ view: 'the coverage view (the report files it watches)', file: 'src/services/testing/codeCoverage/coverageView.ts' }],
    'shinobi.nuget.includePrerelease': [{ view: 'NuGet Package Manager (#225)', file: 'src/webview/providers/NuGetCustomEditorProvider.ts' }],
    'shinobi.nuget.packageSources': [{ view: 'NuGet Package Manager (#225)', file: 'src/webview/providers/NuGetCustomEditorProvider.ts' }],
    'shinobi.nuget.checkForUpdates': [
        { view: 'Solution Explorer (Dependencies > Packages: "4.3.0 available")', file: 'src/activation/nuget.ts' },
        { view: "a project file's editor (newer versions on PackageReference)", file: 'src/services/nuget/projectFileNuGet.ts' },
    ],
    // The Startup configuration (launch.json, tasks.json) carries them: F5 runs what was written
    'shinobi.debug.console': startupConfiguration(),
    'shinobi.build.maxCpuCount': startupConfiguration(),
    'shinobi.build.reuseNodes': startupConfiguration(),
    'shinobi.build.emitGeneratedFiles': startupConfiguration(),
};

/** Settings read each time they are used: nothing open shows them (the Options tab shows all, see below) */
const READ_ON_USE: Record<string, string> = {
    'shinobi.solutionExplorer.trackActiveItem': 'read at each change of the active editor',
    'shinobi.solution.openFolderOfFile': 'read when a solution or project file opens without a folder',
    'shinobi.solution.recentCount': 'read each time the recent list is written or shown (a function is handed over)',
    'shinobi.solution.offerSlnxConversion': 'read when a solution opens',
    'shinobi.solution.offerNugetConfigMove': 'read when a solution opens',
    'shinobi.nuget.offerV3Migration': 'read when a solution opens',
    'shinobi.refactorings.disabled': 'read at each lightbulb and Refactor menu',
    'shinobi.debug.hotReloadOnStartWithoutDebugging': 'read at each Ctrl+F5',
    'shinobi.debug.checkDevCertificate': 'read at each start',
    'shinobi.build.fastUpToDateCheck': 'read at each build',
    'shinobi.editorConfig.openInDesigner': 'read at each tab opened',
    'shinobi.codeCleanup.severity': 'read at each Code Cleanup',
    'shinobi.tests.discoverAfterBuild': 'read at the end of each build',
    'shinobi.tests.verbosity': 'read at each test run',
};

function severityFilter(): Listener[] {
    return [
        { view: 'Error List', file: 'src/webview/providers/ErrorListViewProvider.ts', via: 'affectsSeverityFilter' },
        { view: "Solution Explorer's error marks and the status bar counts", file: 'src/services/diagnostics/diagnosticsService.ts', via: 'affectsSeverityFilter' },
    ];
}

function startupConfiguration(): Listener[] {
    return [{ view: 'the Startup configuration in launch.json and tasks.json (F5)', file: 'src/activation/startup.ts', via: 'STARTUP_SETTINGS' }];
}

/** The settings package.json declares */
function declaredSettings(): string[] {
    const configuration = JSON.parse(source('package.json')).contributes.configuration;
    return (Array.isArray(configuration) ? configuration : [configuration]).flatMap((section: { properties: object }) => Object.keys(section.properties));
}

/** A string constant of the file (`const NAME = '...'`, exported or not) */
function constantOf(text: string, name: string): string | undefined {
    return new RegExp(`const ${name}\\s*=\\s*'([^']*)'`).exec(text)?.[1];
}

/** The sections a file's `affectsConfiguration(...)` calls test: literals, templates and constants of the file resolved */
function listenedSections(text: string): string[] {
    return [...text.matchAll(/affectsConfiguration\(([^)]*)\)/g)].flatMap(([, argument]) => {
        const trimmed = argument.trim();
        const literal = /^['`](.*)['`]$/.exec(trimmed);
        if (literal) {
            const resolved = literal[1].replace(/\$\{(\w+)\}/g, (_match, name: string) => constantOf(text, name) ?? `\${${name}}`);
            return [resolved];
        }
        const constant = /^\w+$/.test(trimmed) ? constantOf(text, trimmed) : undefined;
        return constant ? [constant] : [];
    });
}

/** Whether an event for `section` reaches a listener for `setting` (VS Code's affectsConfiguration: the setting or a parent) */
const affects = (setting: string, section: string) => setting === section || setting.startsWith(`${section}.`);

describe('every setting is classified', () => {
    it('each setting of package.json is either shown by an open view or read each time it is used, not both', () => {
        const declared = declaredSettings().sort();
        const classified = [...Object.keys(SHOWN_BY_OPEN_VIEW), ...Object.keys(READ_ON_USE)].sort();
        expect(classified).toEqual(declared);
    });
});

describe('a change reaches the open view', () => {
    const rows = Object.entries(SHOWN_BY_OPEN_VIEW).flatMap(([setting, listeners]) => listeners.map(listener => [setting, listener] as const));

    it.each(rows)('%s: %o', (setting, listener) => {
        const text = source(listener.file);
        expect(text).toMatch(/onDidChangeConfiguration|configurationChanged/);
        if (listener.via) {
            expect(text).toContain(listener.via);
        } else {
            // The setting itself or a section of it; the whole `shinobi` section is only the Options tab's
            expect(listenedSections(text).filter(section => section !== 'shinobi').some(section => affects(setting, section))).toBe(true);
        }
    });

    it('the helpers: the severity filter listens for all four severity settings, the Startup configuration for its four', () => {
        const filterSections = listenedSections(source('src/services/diagnostics/diagnosticsFilter.ts'));
        for (const setting of Object.keys(SHOWN_BY_OPEN_VIEW).filter(key => SHOWN_BY_OPEN_VIEW[key].some(listener => listener.via === 'affectsSeverityFilter'))) {
            expect(filterSections.some(section => affects(setting, section))).toBe(true);
        }
        const startupSettings = Object.keys(SHOWN_BY_OPEN_VIEW).filter(key => SHOWN_BY_OPEN_VIEW[key].some(listener => listener.via === 'STARTUP_SETTINGS'));
        expect([...STARTUP_SETTINGS].sort()).toEqual(startupSettings.sort());
    });

    it('the Options tab follows every setting', () => {
        expect(listenedSections(source('src/webview/providers/OptionsPanel.ts'))).toContain('shinobi');
    });

    it('a listener tests only settings that exist (a renamed setting leaves no listener behind)', () => {
        const declared = declaredSettings();
        const files = listSourceFiles(path.join(ROOT, 'src')).filter(file => !/\.(test|spec)\.tsx?$/.test(file));
        const stale = files.flatMap(file => listenedSections(fs.readFileSync(file, 'utf8'))
            .filter(section => section.startsWith('shinobi') && !section.includes('${') && !declared.some(setting => affects(setting, section)))
            .map(section => `${path.relative(ROOT, file)}: ${section}`));
        expect(stale).toEqual([]);
    });
});

describe('the Startup configuration follows every setting it is written with', () => {
    // What launch.json and tasks.json get (launchFiles.ts: the StartupPreBuild task's switches; debugConfigService.ts: the console): F5
    // runs what was written, so each setting read there has to write them again when it changes (STARTUP_SETTINGS)
    const WRITERS = ['src/services/debug/launch/launchFiles.ts', 'src/services/debug/debugConfigService.ts'];

    it.each(WRITERS)('%s', writer => {
        const used = [...new Set([...source(writer).matchAll(/Settings\.(\w+)\(/g)].map(match => match[1]))];
        expect(used.length).toBeGreaterThan(0);
        const keys = used.flatMap(accessor => settingsOfAccessor(accessor));
        expect(keys.filter(key => !STARTUP_SETTINGS.includes(key))).toEqual([]);
    });
});

/** The settings a `Settings.<accessor>()` of services/shared/settings.ts reads */
function settingsOfAccessor(accessor: string): string[] {
    const text = source('src/services/shared/settings.ts');
    const start = text.indexOf(`    ${accessor}: `);
    expect(start).toBeGreaterThan(-1);
    const next = text.slice(start + 1).search(/\n    \w+: /);
    const body = next === -1 ? text.slice(start) : text.slice(start, start + 1 + next);
    const section = /getConfiguration\('([^']+)'\)/.exec(body)?.[1];
    const keys = [...body.matchAll(/\.get<[^>]*>\('([^']+)'/g)].map(match => `${section}.${match[1]}`);
    expect(keys.length).toBeGreaterThan(0);
    return keys;
}

function listSourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === 'test' || entry.name === 'node_modules' ? [] : listSourceFiles(full);
        }
        return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
}
