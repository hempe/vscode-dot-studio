/**
 * Exception Settings: which exception types the .NET debugger breaks on, and how that becomes the debugger's
 * `setExceptionBreakpoints` request. Pure (no `vscode`): the Exception Settings webview computes its checkboxes with it too.
 *
 * Every C# debugger (vsdbg, netcoredbg, DotRush's clrdbg) takes a condition on its two exception filters: a comma-separated list
 * of full type names to break on, or `!` and a list to skip (probe 2026-12-17, branch probe/exception-settings). Only vsdbg reads
 * DAP's per-type `exceptionOptions`, so the settings are sent as conditions on the filters, which all of them understand.
 *
 * What the user sets in the window wins over the Breakpoints section; what they have not set follows it (its All Exceptions and
 * User-Unhandled Exceptions checkboxes, and their conditions).
 */

/** A set of exception types: every type, only the listed ones, or every type except the listed ones */
export type TypeSet =
    | { kind: 'all' }
    | { kind: 'only'; types: string[] }
    | { kind: 'except'; types: string[] };

export const ALL_TYPES: TypeSet = { kind: 'all' };
export const NO_TYPES: TypeSet = { kind: 'only', types: [] };

/** One type's own choices; a column left undefined follows the column's default */
export interface ExceptionOverride {
    thrown?: boolean;
    userUnhandled?: boolean;
}

/** What the Exception Settings window stores per workspace */
export interface ExceptionSettings {
    /** The Common Language Runtime Exceptions row: true = every type, false = none, undefined = as the Breakpoints section says */
    allThrown?: boolean;
    allUserUnhandled?: boolean;
    /** Per type (full name) */
    overrides: Record<string, ExceptionOverride>;
    /** Types the user added to the list */
    custom: string[];
}

export const DEFAULT_SETTINGS: ExceptionSettings = { overrides: {}, custom: [] };

/** The Breakpoints section's exception filters, read from the request VS Code sent the debugger */
export interface EditorFilters {
    thrown: TypeSet;
    userUnhandled: TypeSet;
}

/** The filter ids the debugger announced (both C# debuggers use these) */
export interface FilterIds {
    thrown: string;
    userUnhandled: string;
}

export const DEFAULT_FILTER_IDS: FilterIds = { thrown: 'all', userUnhandled: 'user-unhandled' };

/** DAP's `setExceptionBreakpoints` arguments (the parts the C# debuggers read) */
export interface ExceptionBreakpointsArgs {
    filters: string[];
    filterOptions?: Array<{ filterId: string; condition?: string }>;
    exceptionOptions?: unknown[];
}

export type ExceptionColumn = 'thrown' | 'userUnhandled';

const unique = (types: readonly string[]) => [...new Set(types)];

/** The filters' ids from the debugger's `exceptionBreakpointFilters` (missing ones: the usual ids) */
export function filterIdsOf(filters: ReadonlyArray<{ filter: string }> | undefined): FilterIds {
    const ids = (filters ?? []).map(entry => entry.filter);
    return {
        thrown: ids.find(id => /^all$|thrown/i.test(id)) ?? DEFAULT_FILTER_IDS.thrown,
        userUnhandled: ids.find(id => /user/i.test(id)) ?? DEFAULT_FILTER_IDS.userUnhandled,
    };
}

/** The types of a filter's condition: `A, B` breaks on A and B, `!A, B` on everything else, an empty condition on everything */
export function parseCondition(condition: string | undefined): TypeSet {
    const text = (condition ?? '').trim();
    if (!text) {
        return ALL_TYPES;
    }
    const negative = text.startsWith('!');
    const types = unique((negative ? text.slice(1) : text).split(/[,\s]+/).map(type => type.trim()).filter(Boolean));
    if (negative) {
        return types.length ? { kind: 'except', types } : ALL_TYPES;
    }
    return { kind: 'only', types };
}

/** The condition that says `set` (undefined: no condition, every type); the caller leaves the filter out for no types */
export function conditionOf(set: TypeSet): string | undefined {
    if (set.kind === 'all' || (set.kind === 'except' && set.types.length === 0)) {
        return undefined;
    }
    return (set.kind === 'except' ? '!' : '') + set.types.join(', ');
}

export function isEmpty(set: TypeSet): boolean {
    return set.kind === 'only' && set.types.length === 0;
}

export function contains(set: TypeSet, type: string): boolean {
    switch (set.kind) {
        case 'all': return true;
        case 'only': return set.types.includes(type);
        case 'except': return !set.types.includes(type);
    }
}

/** Every type that is in `a` or `b` */
export function union(a: TypeSet, b: TypeSet): TypeSet {
    if (a.kind === 'all' || b.kind === 'all') {
        return ALL_TYPES;
    }
    if (a.kind === 'only' && b.kind === 'only') {
        return { kind: 'only', types: unique([...a.types, ...b.types]) };
    }
    if (a.kind === 'except' && b.kind === 'except') {
        return normalize({ kind: 'except', types: a.types.filter(type => b.types.includes(type)) });
    }
    const only = a.kind === 'only' ? a : b as { types: string[] };
    const except = a.kind === 'except' ? a : b as { types: string[] };
    return normalize({ kind: 'except', types: except.types.filter(type => !only.types.includes(type)) });
}

/** `set` with `include` added and `exclude` taken out */
export function adjust(set: TypeSet, include: readonly string[], exclude: readonly string[]): TypeSet {
    if (set.kind === 'only') {
        return { kind: 'only', types: unique([...set.types, ...include]).filter(type => !exclude.includes(type)) };
    }
    const excluded = set.kind === 'except' ? set.types : [];
    return normalize({ kind: 'except', types: unique([...excluded, ...exclude]).filter(type => !include.includes(type)) });
}

function normalize(set: TypeSet): TypeSet {
    return set.kind === 'except' && set.types.length === 0 ? ALL_TYPES : set;
}

/** The Breakpoints section's filters, read from VS Code's request: a ticked filter, with its condition if it has one */
export function editorFiltersOf(args: ExceptionBreakpointsArgs, ids: FilterIds): EditorFilters {
    const read = (id: string): TypeSet => {
        let set = args.filters?.includes(id) ? ALL_TYPES : NO_TYPES;
        for (const option of args.filterOptions ?? []) {
            if (option.filterId === id) {
                set = union(set, parseCondition(option.condition));
            }
        }
        return set;
    };
    return { thrown: read(ids.thrown), userUnhandled: read(ids.userUnhandled) };
}

/** True when the window holds no choice: the debugger then gets exactly what VS Code sends */
export function isDefault(settings: ExceptionSettings): boolean {
    return settings.allThrown === undefined && settings.allUserUnhandled === undefined
        && Object.values(settings.overrides).every(entry => entry.thrown === undefined && entry.userUnhandled === undefined);
}

/** A column before the types' own choices: the root row's choice, or the Breakpoints section's filter */
export function columnBase(settings: ExceptionSettings, editor: EditorFilters, column: ExceptionColumn): TypeSet {
    const all = column === 'thrown' ? settings.allThrown : settings.allUserUnhandled;
    return all === undefined ? editor[column] : all ? ALL_TYPES : NO_TYPES;
}

/** The types a column breaks on, with the types' own choices */
export function effectiveSet(settings: ExceptionSettings, editor: EditorFilters, column: ExceptionColumn): TypeSet {
    const include: string[] = [];
    const exclude: string[] = [];
    for (const [type, entry] of Object.entries(settings.overrides)) {
        const value = entry[column];
        if (value === true) {
            include.push(type);
        } else if (value === false) {
            exclude.push(type);
        }
    }
    return adjust(columnBase(settings, editor, column), include, exclude);
}

/** Whether the debugger breaks on `type` in `column` */
export function breaksOn(settings: ExceptionSettings, editor: EditorFilters, column: ExceptionColumn, type: string): boolean {
    return contains(effectiveSet(settings, editor, column), type);
}

/**
 * The request the debugger gets: VS Code's own with the two exception filters replaced by the merged sets. Other filters
 * VS Code sent stay as they were. `exceptionOptions` are dropped: with them vsdbg ignores the filters.
 */
export function mergeRequest(vscodeArgs: ExceptionBreakpointsArgs, ids: FilterIds, settings: ExceptionSettings): ExceptionBreakpointsArgs {
    const editor = editorFiltersOf(vscodeArgs, ids);
    const ours = new Set([ids.thrown, ids.userUnhandled]);
    const filters = (vscodeArgs.filters ?? []).filter(id => !ours.has(id));
    const filterOptions = (vscodeArgs.filterOptions ?? []).filter(option => !ours.has(option.filterId));
    for (const [id, column] of [[ids.thrown, 'thrown'], [ids.userUnhandled, 'userUnhandled']] as const) {
        const set = effectiveSet(settings, editor, column);
        if (isEmpty(set)) {
            continue;
        }
        const condition = conditionOf(set);
        filterOptions.push(condition === undefined ? { filterId: id } : { filterId: id, condition });
    }
    return { filters, filterOptions };
}

/** A type's choice in a column set to `value`; dropped when it is what the column does anyway */
export function withChoice(settings: ExceptionSettings, editor: EditorFilters, column: ExceptionColumn, type: string, value: boolean): ExceptionSettings {
    const overrides = { ...settings.overrides };
    const entry: ExceptionOverride = { ...overrides[type] };
    if (contains(columnBase(settings, editor, column), type) === value) {
        delete entry[column];
    } else {
        entry[column] = value;
    }
    if (entry.thrown === undefined && entry.userUnhandled === undefined) {
        delete overrides[type];
    } else {
        overrides[type] = entry;
    }
    return { ...settings, overrides };
}

/** The Common Language Runtime Exceptions row's checkbox: every type or none, the types' own choices in that column cleared */
export function withAll(settings: ExceptionSettings, column: ExceptionColumn, value: boolean): ExceptionSettings {
    const overrides: Record<string, ExceptionOverride> = {};
    for (const [type, entry] of Object.entries(settings.overrides)) {
        const rest: ExceptionOverride = { ...entry };
        delete rest[column];
        if (rest.thrown !== undefined || rest.userUnhandled !== undefined) {
            overrides[type] = rest;
        }
    }
    return column === 'thrown'
        ? { ...settings, allThrown: value, overrides }
        : { ...settings, allUserUnhandled: value, overrides };
}

/** The root row's checkbox: checked for every type, mixed for some, empty for none */
export function rootState(set: TypeSet): 'checked' | 'mixed' | 'unchecked' {
    if (set.kind === 'all') {
        return 'checked';
    }
    return set.kind === 'except' || set.types.length > 0 ? 'mixed' : 'unchecked';
}

/** A type name as the debuggers match it: a full name, no spaces or commas (they separate the list) */
export function isValidTypeName(name: string): boolean {
    return /^[A-Za-z_][A-Za-z0-9_`]*(\.[A-Za-z_][A-Za-z0-9_`]*)*(\+[A-Za-z_][A-Za-z0-9_`]*)*$/.test(name.trim());
}

/** The exception's full type name from DAP's `exceptionInfo` answer (`CLR/System.X` or the details) */
export function exceptionTypeOf(info: { exceptionId?: string; details?: { fullTypeName?: string; typeName?: string } } | undefined): string | undefined {
    const name = info?.details?.fullTypeName ?? info?.exceptionId?.replace(/^CLR\//, '') ?? info?.details?.typeName;
    return name?.trim() || undefined;
}
