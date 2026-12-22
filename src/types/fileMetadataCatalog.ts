// The item metadata the file Properties tab shows, as Visual Studio's Properties window lists them for a file of an
// SDK-style project (Advanced: Build Action, Copy to Output Directory, Custom Tool, Custom Tool Namespace; Misc: File
// Name, Full Path). No imports: the webview reads this file too. Labels are English keys, translated where shown.

export interface FileMetadataDefinition {
    /** The MSBuild metadata name */
    readonly name: string;
    readonly label: string;
    readonly description: string;
    readonly editor: 'enum' | 'text';
    /** enum: the values in Visual Studio's order */
    readonly values?: readonly string[];
    readonly valueLabels?: Readonly<Record<string, string>>;
    /**
     * The value that means "not set": choosing it takes the metadata out of the project file. `Never` and an empty
     * CopyToOutputDirectory are the same to MSBuild.
     */
    readonly defaultValue: string;
}

export const COPY_TO_OUTPUT = 'CopyToOutputDirectory';

export const FILE_METADATA: readonly FileMetadataDefinition[] = [
    {
        name: COPY_TO_OUTPUT,
        label: 'Copy to Output Directory',
        description: 'Whether the build copies the file to the output folder (`bin`).',
        editor: 'enum',
        values: ['Never', 'Always', 'PreserveNewest'],
        valueLabels: { Never: 'Do not copy', Always: 'Copy always', PreserveNewest: 'Copy if newer', IfDifferent: 'Copy if different' },
        defaultValue: 'Never',
    },
    {
        name: 'Generator',
        label: 'Custom Tool',
        description: 'The single-file generator Visual Studio runs on the file when it is saved (`ResXFileCodeGenerator`, `TextTemplatingFileGenerator`).',
        editor: 'text',
        defaultValue: '',
    },
    {
        name: 'CustomToolNamespace',
        label: 'Custom Tool Namespace',
        description: 'The namespace the custom tool puts its generated code in.',
        editor: 'text',
        defaultValue: '',
    },
];

/** Whether `value` is the metadata's "not set" value (case-insensitive; Never and empty are the same for the copy) */
export function isDefaultValue(definition: FileMetadataDefinition, value: string): boolean {
    const trimmed = value.trim();
    return trimmed === '' || trimmed.toLowerCase() === definition.defaultValue.toLowerCase();
}

/**
 * Build Actions Visual Studio offers in every .NET project, in its order; MSBuild's `AvailableItemName` items
 * (WPF, MAUI, Razor) are added to these.
 */
export const COMMON_ITEM_TYPES: readonly string[] = [
    'None', 'Compile', 'Content', 'EmbeddedResource', 'AdditionalFiles', 'ApplicationDefinition', 'CodeAnalysisDictionary',
    'DesignData', 'DesignDataWithDesignTimeCreatableTypes', 'EntityDeploy', 'Page', 'PRIResource', 'Resource', 'SplashScreen',
    'XamlAppDef',
];

/** Item types that are never a Build Action (MSBuild lists them as AvailableItemName for its own use) */
const NOT_BUILD_ACTIONS = new Set(['Folder', 'Reference', 'ProjectReference', 'PackageReference', 'Analyzer', 'Using', 'Watch']);

/** The Build Actions to offer: the common ones, MSBuild's available item names, and the file's own type, sorted like Visual Studio (alphabetically) */
export function buildActions(available: readonly string[], current: string | undefined): string[] {
    const all = new Map<string, string>();
    for (const type of [...COMMON_ITEM_TYPES, ...available, ...(current ? [current] : [])]) {
        if (type && !NOT_BUILD_ACTIONS.has(type) && !all.has(type.toLowerCase())) {
            all.set(type.toLowerCase(), type);
        }
    }
    return [...all.values()].sort((a, b) => a.localeCompare(b));
}
