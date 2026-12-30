/**
 * The Options tab's pages and controls, built from package.json's `contributes.configuration`: a setting lands on a Visual Studio
 * Tools > Options page by its key, so a new setting shows without being listed here (an unknown key goes to Other; a test keeps
 * that page empty). Pure (no vscode): the extension host builds the definitions, the webview builds its tree and values from them.
 */
import type { OptionChoice, OptionControl, OptionDefinition, OptionInspect, OptionOrigin, OptionScope } from '../../types/options';

/** The pages in the tree's order, with Visual Studio's names where it has the page */
export const OPTION_PAGES: readonly (readonly string[])[] = [
    ['Projects and Solutions', 'General'],
    ['Projects and Solutions', 'Build and Run'],
    ['Debugging', 'General'],
    ['Error List'],
    ['NuGet Package Manager', 'General'],
    ['NuGet Package Manager', 'Package Sources'],
    ['Test', 'General'],
    ['Text Editor', 'Code Cleanup'],
    ['Text Editor', 'C#', 'Code Style'],
    ['Text Editor', 'C#', 'Refactorings'],
];

/** Where a setting no page knows shows */
export const OTHER_PAGE: readonly string[] = ['Other'];

/** Key (after `shinobi.`) → page; the longest matching prefix wins */
const PAGE_BY_PREFIX: Readonly<Record<string, readonly string[]>> = {
    'solutionExplorer.diagnostics.': ['Error List'],
    'solutionExplorer.': ['Projects and Solutions', 'General'],
    'solution.': ['Projects and Solutions', 'General'],
    'build.': ['Projects and Solutions', 'Build and Run'],
    'debug.': ['Debugging', 'General'],
    'diagnostics.': ['Error List'],
    'errorList.': ['Error List'],
    'nuget.packageSources': ['NuGet Package Manager', 'Package Sources'],
    'nuget.': ['NuGet Package Manager', 'General'],
    'tests.': ['Test', 'General'],
    'codeCleanup.': ['Text Editor', 'Code Cleanup'],
    'editorConfig.': ['Text Editor', 'C#', 'Code Style'],
    'refactorings.': ['Text Editor', 'C#', 'Refactorings'],
};

/** Titles in Visual Studio's wording, or clearer than the key's last part; every title needs its Chinese text in l10n */
const TITLES: Readonly<Record<string, string>> = {
    'shinobi.solutionExplorer.location': 'Solution Explorer location',
    'shinobi.solutionExplorer.trackActiveItem': 'Track Active Item in Solution Explorer',
    'shinobi.solutionExplorer.previewSelectedItems': 'Preview Selected Items',
    'shinobi.solution.openFolderOfFile': 'Open the solution of a solution or project file opened in VS Code',
    'shinobi.solution.recentCount': 'Items shown in recently used lists',
    'shinobi.solution.offerSlnxConversion': 'Offer to convert a .sln to .slnx',
    'shinobi.solution.offerNugetConfigMove': 'Offer to move .nuget/NuGet.Config',
    'shinobi.nuget.offerV3Migration': 'Offer to update nuget.org to its V3 address',
    'shinobi.nuget.checkForUpdates': 'Check for package updates',
    'shinobi.nuget.packageSources': 'Manage package sources in the NuGet Package Manager',
    'shinobi.diagnostics.showInfos': 'Show messages',
    'shinobi.errorList.statusBar': 'Show the errors and warnings in the status bar',
    'shinobi.debug.hotReloadOnStartWithoutDebugging': 'Enable Hot Reload when starting without debugging',
    'shinobi.debug.checkDevCertificate': 'Check the HTTPS development certificate',
    'shinobi.debug.inlineValues': 'Show variable values in the editor',
    'shinobi.build.emitGeneratedFiles': 'Write source generator output',
    'shinobi.build.maxCpuCount': 'Maximum number of parallel project builds',
    'shinobi.build.reuseNodes': 'Reuse MSBuild nodes',
    'shinobi.codeCleanup.severity': 'Style fixes to apply',
    'shinobi.editorConfig.openInDesigner': 'Open .editorconfig files in the EditorConfig designer',
    'shinobi.tests.discoverAfterBuild': 'Discover tests after a build',
    'shinobi.tests.verbosity': 'Logging verbosity',
    'shinobi.tests.coverageReports': 'Code coverage reports',
    'shinobi.refactorings.disabled': 'Refactorings turned off',
};

/** The page a setting is on */
export function pageOf(key: string): readonly string[] {
    const name = key.replace(/^shinobi\./, '');
    const prefix = Object.keys(PAGE_BY_PREFIX).filter(candidate => name.startsWith(candidate)).sort((a, b) => b.length - a.length)[0];
    return prefix ? PAGE_BY_PREFIX[prefix] : OTHER_PAGE;
}

/** The title of a setting: the table's, or the key's last part in words (`showAllFiles` → `Show all files`) */
export function titleOf(key: string): string {
    if (TITLES[key]) {
        return TITLES[key];
    }
    const words = (key.split('.').pop() ?? key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

const types = (schema: Record<string, unknown>): string[] =>
    Array.isArray(schema.type) ? schema.type.filter((type): type is string => typeof type === 'string') : typeof schema.type === 'string' ? [schema.type] : [];

/** The control a setting's schema gets; arrays, objects and anything else are edited in settings.json */
export function controlOf(schema: Record<string, unknown>): OptionControl {
    const kinds = types(schema).filter(type => type !== 'null');
    if (Array.isArray(schema.enum) && kinds.length <= 1 && (kinds[0] ?? 'string') === 'string') {
        return 'enum';
    }
    if (kinds.length !== 1) {
        return 'json';
    }
    switch (kinds[0]) {
        case 'boolean':
            return 'boolean';
        case 'integer':
        case 'number':
            return 'number';
        case 'string':
            return 'string';
        default:
            return 'json';
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const number = (value: unknown): number | undefined => typeof value === 'number' ? value : undefined;
const strings = (value: unknown): string[] | undefined => Array.isArray(value) ? value.map(entry => String(entry)) : undefined;

/** The settings of `contributes.configuration` (one section or an array of them), in their order; deprecated ones are left out */
export function readOptionDefinitions(configuration: unknown): OptionDefinition[] {
    const sections = Array.isArray(configuration) ? configuration : [configuration];
    return sections.flatMap(section => {
        const properties = isRecord(section) && isRecord(section.properties) ? section.properties : {};
        return Object.entries(properties).flatMap(([key, schema]): OptionDefinition[] => {
            if (!isRecord(schema) || schema.deprecationMessage !== undefined || schema.markdownDeprecationMessage !== undefined) {
                return [];
            }
            const control = controlOf(schema);
            const descriptions = strings(schema.markdownEnumDescriptions) ?? strings(schema.enumDescriptions) ?? [];
            const choices: OptionChoice[] | undefined = control === 'enum'
                ? (strings(schema.enum) ?? []).map((value, index) => ({ value, ...(descriptions[index] ? { description: descriptions[index] } : {}) }))
                : undefined;
            const scope = text(schema.scope) ?? 'window';
            return [{
                key,
                title: titleOf(key),
                page: pageOf(key),
                control,
                description: text(schema.markdownDescription) ?? text(schema.description) ?? '',
                ...(choices ? { choices } : {}),
                ...(control === 'number' && types(schema).includes('integer') ? { integer: true } : {}),
                ...(number(schema.minimum) !== undefined ? { minimum: number(schema.minimum) } : {}),
                ...(number(schema.maximum) !== undefined ? { maximum: number(schema.maximum) } : {}),
                nullable: types(schema).includes('null'),
                userOnly: scope === 'application' || scope === 'machine',
                default: schema.default,
            }];
        });
    });
}

export interface PageNode {
    /** The page's path joined with `/` */
    readonly id: string;
    readonly title: string;
    readonly children: PageNode[];
}

/** The tree of pages that have settings: the named pages in their order, then the rest (Other) */
export function pageTree(definitions: readonly { readonly page: readonly string[] }[]): PageNode[] {
    const used = new Set(definitions.map(definition => definition.page.join('/')));
    const known = OPTION_PAGES.filter(page => used.has(page.join('/')));
    const others = [...used].filter(id => !OPTION_PAGES.some(page => page.join('/') === id)).map(id => id.split('/'));
    const roots: PageNode[] = [];
    for (const page of [...known, ...others]) {
        let level = roots;
        page.forEach((title, depth) => {
            const id = page.slice(0, depth + 1).join('/');
            let node = level.find(candidate => candidate.id === id);
            if (!node) {
                node = { id, title, children: [] };
                level.push(node);
            }
            level = node.children;
        });
    }
    return roots;
}

export interface OptionValue {
    /** What the control shows: the scope's own value, else what it inherits */
    readonly value: unknown;
    readonly origin: OptionOrigin;
    /** The scope has its own entry (Reset removes it) */
    readonly own: boolean;
    /** User scope: the workspace's value applies instead */
    readonly overriddenByWorkspace: boolean;
}

/** The value a scope shows and where it comes from */
export function optionValue(inspect: OptionInspect, scope: OptionScope): OptionValue {
    const overriddenByWorkspace = scope === 'user' && inspect.workspaceValue !== undefined;
    if (scope === 'workspace' && inspect.workspaceValue !== undefined) {
        return { value: inspect.workspaceValue, origin: 'workspace', own: true, overriddenByWorkspace };
    }
    if (inspect.globalValue !== undefined) {
        return { value: inspect.globalValue, origin: 'user', own: scope === 'user', overriddenByWorkspace };
    }
    return { value: inspect.defaultValue, origin: 'default', own: false, overriddenByWorkspace };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** What to write for a value picked: nothing (`undefined`, the entry is removed) when it is what the scope inherits anyway */
export function valueToWrite(inspect: OptionInspect, scope: OptionScope, value: unknown): unknown {
    const inherited = scope === 'workspace' && inspect.globalValue !== undefined ? inspect.globalValue : inspect.defaultValue;
    return same(value, inherited) ? undefined : value;
}
