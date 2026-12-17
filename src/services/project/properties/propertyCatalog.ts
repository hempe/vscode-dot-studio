// Adapted from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): src/solutionExplorer/projectProperties/propertyCatalog.ts
// The properties the Properties tab offers: the set Visual Studio's project pages show for SDK-style projects,
// grouped like them. Browser-safe (the webview reads the pages and labels too).

export type PropertyPageId = 'application' | 'build' | 'package' | 'debug';
export type PropertyEditorKind = 'text' | 'enum' | 'boolean' | 'frameworks';

export interface PropertyDefinition {
    /** The MSBuild property, spelled as written */
    readonly tag: string;
    /** English label, translated in the webview */
    readonly label: string;
    readonly page: PropertyPageId;
    readonly group: string;
    readonly editor: PropertyEditorKind;
    readonly values?: readonly string[];
    /** English labels of `values` (translated in the webview); a value without one shows as written */
    readonly valueLabels?: Readonly<Record<string, string>>;
    readonly description?: string;
    /** The SDK's value when nothing sets it; tells "default" from "inherited" */
    readonly sdkDefault?: string;
    readonly placeholder?: string;
}

export interface PropertyPage {
    readonly id: PropertyPageId;
    readonly title: string;
    readonly groups: readonly { readonly id: string; readonly title: string }[];
}

export const PROPERTY_PAGES: readonly PropertyPage[] = [
    { id: 'application', title: 'Application', groups: [{ id: 'general', title: 'General' }, { id: 'globalUsings', title: 'Global Usings' }] },
    { id: 'build', title: 'Build', groups: [{ id: 'general', title: 'General' }, { id: 'errors', title: 'Errors and warnings' }, { id: 'events', title: 'Events' }, { id: 'advanced', title: 'Advanced' }] },
    { id: 'package', title: 'Package', groups: [{ id: 'general', title: 'General' }, { id: 'license', title: 'License' }] },
    { id: 'debug', title: 'Debug', groups: [{ id: 'profiles', title: 'Launch profiles' }] },
];

/** The frameworks editor reports under this tag; the writer picks TargetFramework or TargetFrameworks by count */
export const FRAMEWORKS_TAG = 'TargetFrameworks';

export const PROPERTY_CATALOG: readonly PropertyDefinition[] = [
    { tag: 'AssemblyName', label: 'Assembly name', page: 'application', group: 'general', editor: 'text', description: 'The name of the output assembly, without the extension.', placeholder: 'the project name' },
    { tag: 'RootNamespace', label: 'Default namespace', page: 'application', group: 'general', editor: 'text', description: 'The namespace of new files and of generated code.', placeholder: 'the project name' },
    { tag: FRAMEWORKS_TAG, label: 'Target framework', page: 'application', group: 'general', editor: 'frameworks', description: 'One framework writes <TargetFramework>, several (separated by ;) write <TargetFrameworks>.' },
    { tag: 'OutputType', label: 'Output type', page: 'application', group: 'general', editor: 'enum', values: ['Library', 'Exe', 'WinExe'], description: 'A class library or a program.' },
    { tag: 'ImplicitUsings', label: 'Implicit global usings', page: 'application', group: 'globalUsings', editor: 'enum', values: ['enable', 'disable'], description: 'The global usings the SDK adds for the project type.' },
    { tag: 'Nullable', label: 'Nullable', page: 'build', group: 'general', editor: 'enum', values: ['enable', 'disable', 'warnings', 'annotations'], description: 'The nullable context of the whole project.' },
    { tag: 'TreatWarningsAsErrors', label: 'Treat warnings as errors', page: 'build', group: 'errors', editor: 'boolean', sdkDefault: 'false' },
    { tag: 'NoWarn', label: 'Suppress specific warnings', page: 'build', group: 'errors', editor: 'text', description: 'Warning codes separated by ;. Start with $(NoWarn); to keep the inherited ones.' },
    // The pre-build and post-build events of this group are not properties (BuildEventField); this one is
    {
        tag: 'RunPostBuildEvent', label: 'When to run the post-build event', page: 'build', group: 'events', editor: 'enum',
        values: ['Always', 'OnOutputUpdated', 'OnBuildSuccess'],
        valueLabels: { Always: 'Always', OnOutputUpdated: 'When the build updates the project output', OnBuildSuccess: 'On successful build' },
        description: 'Specifies under which condition the post-build event runs.', sdkDefault: 'OnBuildSuccess',
    },
    { tag: 'LangVersion', label: 'Language version', page: 'build', group: 'advanced', editor: 'text', description: 'latest, preview or a number such as 12.0.', placeholder: 'the default of the target framework' },
    { tag: 'GeneratePackageOnBuild', label: 'Generate NuGet package on build', page: 'package', group: 'general', editor: 'boolean', sdkDefault: 'false' },
    { tag: 'PackageId', label: 'Package ID', page: 'package', group: 'general', editor: 'text', placeholder: 'the assembly name' },
    { tag: 'Version', label: 'Package version', page: 'package', group: 'general', editor: 'text', sdkDefault: '1.0.0' },
    { tag: 'Authors', label: 'Authors', page: 'package', group: 'general', editor: 'text' },
    { tag: 'Description', label: 'Description', page: 'package', group: 'general', editor: 'text' },
    { tag: 'RepositoryUrl', label: 'Repository URL', page: 'package', group: 'general', editor: 'text' },
    { tag: 'PackageLicenseExpression', label: 'License expression', page: 'package', group: 'license', editor: 'text', description: 'An SPDX expression such as MIT.' },
];

/** What `dotnet msbuild -getProperty` is asked: the catalog (the frameworks pseudo tag as its two real tags) and where the props and targets files are */
export const EVALUATED_TAGS: readonly string[] = [...new Set([
    ...PROPERTY_CATALOG.flatMap(definition => definition.editor === 'frameworks' ? ['TargetFramework', 'TargetFrameworks'] : [definition.tag]),
    'DirectoryBuildPropsPath', 'DirectoryBuildTargetsPath',
])];

/** The SDK's default; OutputType differs between Microsoft.NET.Sdk (Library) and the Web and Worker SDKs (Exe) */
export function sdkDefaultFor(definition: PropertyDefinition, sdk: string | undefined): string | undefined {
    if (definition.tag !== 'OutputType') {
        return definition.sdkDefault;
    }
    const name = (sdk ?? '').toLowerCase();
    return name.includes('.web') || name.includes('.worker') ? 'Exe' : 'Library';
}
