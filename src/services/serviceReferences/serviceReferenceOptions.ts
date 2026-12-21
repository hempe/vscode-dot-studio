// Configure Service Reference: the options of Visual Studio's WCF Web Service Reference dialog and how they map to the keys
// dotnet-svcutil and Visual Studio keep in `ConnectedService.json` (`ExtendedData`) / `dotnet-svcutil.params.json` (`options`).
// No vscode or Node imports: the webview uses the lists and the validation too.

/** `typeReuseMode`: svcutil's TypeReuseMode (None, Specified, All) */
export type TypeReuseMode = 'None' | 'Specified' | 'All';

/** Visual Studio's "Collection type" choices (the default first) */
export const COLLECTION_TYPES: readonly string[] = [
    'System.Array',
    'System.Collections.Generic.List`1',
    'System.Collections.Generic.LinkedList`1',
    'System.Collections.ObjectModel.Collection`1',
    'System.Collections.ObjectModel.ObservableCollection`1',
    'System.ComponentModel.BindingList`1',
    'System.Collections.ArrayList',
];

/** Visual Studio's "Dictionary collection type" choices (the default first) */
export const DICTIONARY_TYPES: readonly string[] = [
    'System.Collections.Generic.Dictionary`2',
    'System.Collections.Generic.SortedList`2',
    'System.Collections.Generic.SortedDictionary`2',
    'System.Collections.Hashtable',
    'System.Collections.SortedList',
    'System.Collections.Specialized.HybridDictionary',
    'System.Collections.Specialized.ListDictionary',
    'System.Collections.Specialized.OrderedDictionary',
];

/** A reference of the project svcutil can reuse types from, with the identity svcutil writes into `references` */
export interface ReusableReference {
    /**
     * `Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}` (a package), or for a project its assembly in this project's output
     * (`.../bin/Debug/net10.0/Contracts.dll`), as Visual Studio writes it and as `dotnet-svcutil --update` matches it
     */
    readonly identity: string;
    /** What the list shows: the package or project name */
    readonly label: string;
    readonly kind: 'package' | 'project' | 'other';
}

/** What the dialog edits */
export interface ServiceReferenceSettings {
    /** The WSDL: a URL, or a file (relative to the reference's folder, or a full path) */
    readonly address: string;
    /** The CLR namespace of `*` in `namespaceMappings` */
    readonly namespace: string;
    readonly internalAccess: boolean;
    /** `sync`: synchronous operations next to the task-based ones */
    readonly sync: boolean;
    readonly messageContract: boolean;
    readonly collectionType: string;
    readonly dictionaryType: string;
    readonly typeReuseMode: TypeReuseMode;
    /** With `Specified`: the identities of the references to reuse types from */
    readonly references: readonly string[];
}

export function isHttpUrl(address: string): boolean {
    return /^https?:\/\/\S+$/i.test(address.trim());
}

/** A C# namespace: identifiers separated by dots */
export function isValidNamespace(value: string): boolean {
    return /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(value.trim());
}

const isDictionaryType = (type: string) => DICTIONARY_TYPES.includes(type) || /Dictionary|Hashtable|SortedList(?!`1)|`2$/.test(type);

const asStrings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** The dialog's values from a reference's options (keys as svcutil and Visual Studio write them) */
export function settingsFromOptions(options: Readonly<Record<string, unknown>>): ServiceReferenceSettings {
    const collectionTypes = asStrings(options.collectionTypes);
    const mappings = asStrings(options.namespaceMappings);
    const star = mappings.map(m => /^\s*\*\s*,\s*(.+?)\s*$/.exec(m)?.[1]).find(Boolean);
    const references = asStrings(options.references);
    const mode = options.typeReuseMode;
    return {
        address: asStrings(options.inputs)[0] ?? '',
        namespace: star ?? '',
        internalAccess: options.internalTypeAccess === true,
        sync: options.sync === true,
        messageContract: options.messageContract === true,
        collectionType: collectionTypes.find(type => !isDictionaryType(type)) ?? COLLECTION_TYPES[0],
        dictionaryType: collectionTypes.find(isDictionaryType) ?? DICTIONARY_TYPES[0],
        // svcutil's default without a mode: all references, or the listed ones when there are any
        typeReuseMode: mode === 'None' || mode === 'Specified' || mode === 'All' ? mode : references.length > 0 ? 'Specified' : 'All',
        references: mode === 'All' ? [] : references,
    };
}

/**
 * The options with the dialog's values; keys the dialog does not show (`outputFile`, `serializerMode`, `wrapped`, ...)
 * stay as they are. Like Visual Studio, flags are written only when on.
 */
export function applySettings(options: Readonly<Record<string, unknown>>, settings: ServiceReferenceSettings): Record<string, unknown> {
    const result: Record<string, unknown> = { ...options };
    const address = settings.address.trim();
    // The first input is the service; further inputs (schemas given next to the WSDL) stay, unless the address is a URL
    const otherInputs = asStrings(options.inputs).slice(1);
    result.inputs = isHttpUrl(address) ? [address] : [address, ...otherInputs];

    const otherMappings = asStrings(options.namespaceMappings).filter(m => !/^\s*\*\s*,/.test(m));
    result.namespaceMappings = [`*, ${settings.namespace.trim()}`, ...otherMappings];

    const setFlag = (key: string, on: boolean) => {
        if (on) {
            result[key] = true;
        } else {
            delete result[key];
        }
    };
    setFlag('internalTypeAccess', settings.internalAccess);
    setFlag('sync', settings.sync);
    setFlag('messageContract', settings.messageContract);

    result.collectionTypes = [settings.collectionType, settings.dictionaryType];
    result.typeReuseMode = settings.typeReuseMode;
    if (settings.typeReuseMode === 'Specified' && settings.references.length > 0) {
        result.references = [...settings.references];
    } else {
        // All: svcutil lists every reference of the project itself; None: nothing to reuse
        delete result.references;
    }
    if (settings.typeReuseMode === 'Specified' && settings.references.length === 0) {
        // Nothing picked reuses nothing, as Visual Studio does
        result.typeReuseMode = 'None';
    }
    return orderLikeSvcutil(result);
}

/** svcutil's key order (its option registration order), so a rewritten file differs from Visual Studio's only in values */
const KEY_ORDER = [
    'inputs', 'collectionTypes', 'enableDataBinding', 'excludeTypes', 'internalTypeAccess', 'messageContract', 'namespaceMappings',
    'noStandardLibrary', 'outputFile', 'references', 'runtimeIdentifier', 'serializerMode', 'sync', 'syncOnly', 'targetFramework',
    'typeReuseMode', 'wrapped', 'language',
];

function orderLikeSvcutil(options: Record<string, unknown>): Record<string, unknown> {
    const ordered: Record<string, unknown> = {};
    for (const key of KEY_ORDER) {
        if (key in options) {
            ordered[key] = options[key];
        }
    }
    for (const key of Object.keys(options)) {
        if (!(key in ordered)) {
            ordered[key] = options[key];
        }
    }
    return ordered;
}

/** The identity svcutil gives a package: `Assembly, {Package, Version}` (the package's main assembly has its name) */
export function packageIdentity(id: string, version: string): string {
    return `${id}, {${id}, ${version}}`;
}

/** The name a stored reference identity shows: the assembly / package, or the project file's name */
export function referenceLabel(identity: string): string {
    const braced = /^([^{]*?),?\s*\{\s*([^,}]+)/.exec(identity);
    if (braced) {
        return (braced[1].trim() || braced[2].trim());
    }
    const file = identity.split(/[\\/]/).pop() ?? identity;
    return file.replace(/\.((cs|vb|fs)proj|dll)$/i, '');
}
