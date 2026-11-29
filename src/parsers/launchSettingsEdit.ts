// Ported from jomblebee/csharp-solution-explorer (MIT, Copyright (c) 2026 jomblebee): src/solutionExplorer/parsers/launchSettingsWriter.ts
/**
 * Writes a project's `Properties/launchSettings.json` back to disk, VS-compatibly. Like
 * `launchSettingsRead.ts` this is pure (no vscode, no MSBuild, no fs) so it stays unit-testable; the
 * file read/write lives in the service.
 *
 * The one rule that matters: the file is never re-serialized, neither from the `LaunchProfile` model
 * (that would drop everything the reader does not model: `$schema`, `iisSettings`, per-profile keys
 * like `nativeDebugging`, `hotReloadEnabled`, `inspectUri`, ...) nor from a parsed copy (that would
 * drop the comments and the formatting). The edits go through jsonc-parser's `modify`, one per changed
 * key, so comments, key order, indentation and untouched profiles stay byte for byte as they were.
 * A profile is renamed by replacing its key in place.
 *
 * Write rules chosen for parity with what Visual Studio / `dotnet new` emit:
 *  - optional string fields are written when non-empty and the key is *deleted* when cleared;
 *  - `environmentVariables` is written as an object, and the key is dropped when empty;
 *  - `launchBrowser` is written only when `true` (VS omits it when false);
 *  - `dotnetRunMessages` is preserved with its value when the original profile had the key, and
 *    otherwise omitted, never injected (its default is `true` anyway);
 *  - the order of existing profiles is kept; profiles that are new are appended in `edit.order`;
 *  - a new or empty file is two-space indented with a trailing newline and carries a UTF-8 BOM
 *    (`dotnet new` writes one); an existing file keeps its BOM, indentation and line endings;
 *  - a file that cannot be parsed is refused (`LaunchSettingsUnreadableError`), never replaced.
 */

import { applyEdits, modify, parseTree, findNodeAtLocation, Node } from 'jsonc-parser';
import { isDeepStrictEqual } from 'util';
import { detectFormatting, parseJsonc } from '../core/jsonc';
import { LaunchProfile, readProfile } from './launchSettingsRead';

const SCHEMA_URL = 'http://json.schemastore.org/launchsettings.json';
const BOM = '\uFEFF';

/** The subset of profile fields the editor owns and writes; mirrors `LaunchProfile` minus `name`. */
export interface EditableProfileFields {
    commandName: string;
    executablePath?: string;
    commandLineArgs?: string;
    workingDirectory?: string;
    applicationUrl?: string;
    launchUrl?: string;
    launchBrowser: boolean;
    dotnetRunMessages: boolean;
    environmentVariables: Record<string, string>;
}

export interface LaunchSettingsEdit {
    /** Final profile names, in the order they should appear. */
    order: string[];
    /** Editable fields per final profile name. */
    profiles: Record<string, EditableProfileFields>;
    /** Final name -> original name, so a renamed profile keeps its unknown raw keys. */
    renames?: Record<string, string>;
}

/** The file has content, but it is not a JSON object (with comments) that can be edited safely */
export class LaunchSettingsUnreadableError extends Error {
    constructor(reason: string) {
        super(`launchSettings.json cannot be read: ${reason}`);
        this.name = 'LaunchSettingsUnreadableError';
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The `{ "$schema": ..., "profiles": {} }` scaffold for a project that has no launch settings yet. */
export function emptyLaunchSettings(): Record<string, unknown> {
    return { $schema: SCHEMA_URL, profiles: {} };
}

/**
 * Applies `edit` to `originalText` and returns the new file text. An empty file gets a fresh
 * scaffold; throws `LaunchSettingsUnreadableError` for a file that is not valid JSON.
 */
export function applyLaunchSettingsEdit(originalText: string, edit: LaunchSettingsEdit): string {
    const hadBom = originalText.charCodeAt(0) === 0xfeff;
    const original = hadBom ? originalText.slice(1) : originalText;

    if (original.trim().length === 0) {
        const profiles: Record<string, unknown> = {};
        for (const name of edit.order) {
            const fields = edit.profiles[name];
            if (fields) {
                profiles[name] = desiredProfile({}, fields);
            }
        }
        return BOM + JSON.stringify({ ...emptyLaunchSettings(), profiles }, null, 2) + '\n';
    }

    const { value, errors } = parseJsonc(original);
    if (errors.length > 0) {
        throw new LaunchSettingsUnreadableError(errors.join(', '));
    }
    if (!isPlainObject(value)) {
        throw new LaunchSettingsUnreadableError('the top level is not an object');
    }

    const formattingOptions = detectFormatting(original);
    const edits = (text: string, path: (string | number)[], newValue: unknown) =>
        applyEdits(text, modify(text, path, newValue, { formattingOptions }));

    let text = original;
    if (!isPlainObject(value.profiles)) {
        text = edits(text, ['profiles'], {});
    }
    const oldProfiles = isPlainObject(value.profiles) ? value.profiles : {};
    const renames = edit.renames ?? {};
    const finalNames = edit.order.filter(name => edit.profiles[name]);

    // Where each final profile's raw object comes from, and which old profiles are renamed in place
    const kept = new Set<string>();
    const renamedInPlace = new Map<string, string>(); // old name -> new name
    const sources = new Map<string, string>();
    for (const name of finalNames) {
        const source = renames[name] ?? name;
        sources.set(name, source);
        if (source === name) {
            kept.add(name);
        }
    }
    for (const name of finalNames) {
        const source = sources.get(name)!;
        if (source !== name && !kept.has(source) && !renamedInPlace.has(source) && source in oldProfiles) {
            renamedInPlace.set(source, name);
        }
    }

    for (const oldName of Object.keys(oldProfiles)) {
        if (!kept.has(oldName) && !renamedInPlace.has(oldName)) {
            text = edits(text, ['profiles', oldName], undefined);
        }
    }
    for (const [oldName, newName] of renamedInPlace) {
        text = renameKey(text, ['profiles'], oldName, newName);
    }

    for (const name of finalNames) {
        const source = sources.get(name)!;
        const oldRaw = isPlainObject(oldProfiles[source]) ? (oldProfiles[source] as Record<string, unknown>) : {};
        const wanted = desiredProfile(oldRaw, edit.profiles[name]);
        const exists = kept.has(name) || [...renamedInPlace.values()].includes(name);

        if (!exists) {
            text = edits(text, ['profiles', name], wanted);
            continue;
        }
        // Only the fields the user changed: the reader drops keys like `"commandLineArgs": ""` or
        // `"launchBrowser": false`, so writing every field would rewrite profiles nobody touched
        const before = toEditable(readProfile(source, oldRaw));
        for (const key of changedFields(before, edit.profiles[name])) {
            if (isDeepStrictEqual(oldRaw[key], wanted[key])) {
                continue;
            }
            if (key === 'environmentVariables' && isPlainObject(oldRaw[key]) && isPlainObject(wanted[key])) {
                text = editEnvironment(text, name, oldRaw[key], wanted[key], edits);
            } else {
                text = edits(text, ['profiles', name, key], wanted[key]);
            }
        }
    }

    return hadBom ? BOM + text : text;
}

/** The editable fields of a profile as the reader models it */
export function toEditable(profile: LaunchProfile): EditableProfileFields {
    return {
        commandName: profile.commandName,
        executablePath: profile.executablePath,
        commandLineArgs: profile.commandLineArgs,
        workingDirectory: profile.workingDirectory,
        applicationUrl: profile.applicationUrl,
        launchUrl: profile.launchUrl,
        launchBrowser: profile.launchBrowser,
        dotnetRunMessages: profile.dotnetRunMessages,
        environmentVariables: { ...profile.environmentVariables },
    };
}

const TEXT_FIELDS = ['commandName', 'executablePath', 'commandLineArgs', 'workingDirectory', 'applicationUrl', 'launchUrl'] as const;

/** The editable fields that differ (an empty text field is the same as a missing one: both are not written) */
function changedFields(before: EditableProfileFields, after: EditableProfileFields): (keyof EditableProfileFields)[] {
    const changed: (keyof EditableProfileFields)[] = TEXT_FIELDS.filter(key => (before[key] ?? '') !== (after[key] ?? ''));
    for (const key of ['launchBrowser', 'dotnetRunMessages'] as const) {
        if (before[key] !== after[key]) {
            changed.push(key);
        }
    }
    if (!isDeepStrictEqual(before.environmentVariables, { ...after.environmentVariables })) {
        changed.push('environmentVariables');
    }
    return changed;
}

/** Changes only the environment variables that differ, so the others keep their lines and comments */
function editEnvironment(
    text: string,
    profile: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>,
    edits: (text: string, path: (string | number)[], value: unknown) => string,
): string {
    for (const key of Object.keys({ ...before, ...after })) {
        // The reader gives numbers and booleans as text: an untouched `"PORT": 5000` stays a number
        const unchanged = isDeepStrictEqual(before[key], after[key]) || (typeof before[key] !== 'string' && String(before[key]) === after[key]);
        if (!unchanged) {
            text = edits(text, ['profiles', profile, 'environmentVariables', key], after[key]);
        }
    }
    return text;
}

/** Replaces the key `oldName` of the object at `path` by `newName`, leaving its value and everything around */
function renameKey(text: string, path: (string | number)[], oldName: string, newName: string): string {
    const root = parseTree(text);
    const container: Node | undefined = root && findNodeAtLocation(root, path);
    const property = container?.children?.find(child => child.type === 'property' && child.children?.[0]?.value === oldName);
    const key = property?.children?.[0];
    if (!key) {
        return text;
    }
    return text.slice(0, key.offset) + JSON.stringify(newName) + text.slice(key.offset + key.length);
}

/** The raw profile after the editor-owned keys are overwritten, per the write rules above */
function desiredProfile(oldRaw: Record<string, unknown>, fields: EditableProfileFields): Record<string, unknown> {
    const base = { ...oldRaw };
    const hadDotnetRunMessages = 'dotnetRunMessages' in base;

    base.commandName = fields.commandName;
    setOrDelete(base, 'executablePath', fields.executablePath);
    setOrDelete(base, 'commandLineArgs', fields.commandLineArgs);
    setOrDelete(base, 'workingDirectory', fields.workingDirectory);
    setOrDelete(base, 'applicationUrl', fields.applicationUrl);
    setOrDelete(base, 'launchUrl', fields.launchUrl);

    if (fields.launchBrowser) {
        base.launchBrowser = true;
    } else {
        delete base.launchBrowser;
    }

    // Preserve an author's explicit value; never inject the key where it was absent (default is true).
    if (hadDotnetRunMessages) {
        base.dotnetRunMessages = fields.dotnetRunMessages;
    } else {
        delete base.dotnetRunMessages;
    }

    if (Object.keys(fields.environmentVariables).length > 0) {
        base.environmentVariables = { ...fields.environmentVariables };
    } else {
        delete base.environmentVariables;
    }

    return base;
}

function setOrDelete(target: Record<string, unknown>, key: string, value: string | undefined): void {
    if (value !== undefined && value.length > 0) {
        target[key] = value;
    } else {
        delete target[key];
    }
}
