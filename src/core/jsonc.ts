import { applyEdits, FormattingOptions, modify, parse, ParseError, printParseErrorCode } from 'jsonc-parser';
import { isDeepStrictEqual } from 'util';

/**
 * Helpers for VS Code's JSON-with-comments files (launch.json, tasks.json, launchSettings.json).
 * Edits go through jsonc-parser so comments, ordering and formatting of everything else are kept.
 */

export interface JsoncParseResult {
    value: any;
    /** Human-readable syntax errors; empty when the text is valid JSONC */
    errors: string[];
    /** Where each error is, as offsets into the text (without its byte order mark) */
    errorOffsets: number[];
}

/** The text without a leading byte order mark, which `JSON.parse` and jsonc-parser refuse (Visual Studio, Notepad and PowerShell 5 write one) */
export function stripBom(text: string): string {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

export function parseJsonc(text: string): JsoncParseResult {
    const parseErrors: ParseError[] = [];
    // Visual Studio writes launchSettings.json (and others) with a byte order mark, which the parser takes for an invalid symbol
    const value = parse(stripBom(text), parseErrors, { allowTrailingComma: true, disallowComments: false });
    const errors = parseErrors.map(e => `${printParseErrorCode(e.error)} at offset ${e.offset}`);
    return { value, errors, errorOffsets: parseErrors.map(e => e.offset) };
}

/** Uses the indentation and line endings already present in the text, 4 spaces otherwise */
export function detectFormatting(text: string): FormattingOptions {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const indent = text.match(/^([ \t]+)\S/m)?.[1];
    if (indent?.startsWith('\t')) {
        return { insertSpaces: false, tabSize: 4, eol };
    }
    return { insertSpaces: true, tabSize: indent?.length ?? 4, eol };
}

/** The properties of a generated entry the extension writes; a function gets the entry being replaced */
export type OwnedKeys = readonly string[] | ((existing: Record<string, unknown>) => readonly string[]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Replaces the first item of the top-level array `arrayKey` that matches `isMatch` with `item`,
 * or inserts `item` at the start or end of the array if none matches.
 * Returns the text unchanged if the matching item already equals `item`.
 *
 * With `ownedKeys` (an entry the extension generates, like the "Startup" configuration), only the properties the
 * extension owns are rewritten: the owned keys and every key of `item`. An owned key `item` lacks is removed; any
 * other property of the existing entry (a user's own `justMyCode`, `symbolOptions`, ...) is kept with its comments.
 */
export function upsertArrayItem(
    text: string,
    arrayKey: string,
    isMatch: (item: any) => boolean,
    item: unknown,
    position: 'first' | 'last',
    ownedKeys?: OwnedKeys
): string {
    const { value } = parseJsonc(text);
    const array: unknown[] | undefined = Array.isArray(value?.[arrayKey]) ? value[arrayKey] : undefined;
    const formattingOptions = detectFormatting(text);

    if (!array) {
        return applyEdits(text, modify(text, [arrayKey], [item], { formattingOptions }));
    }

    const index = array.findIndex(isMatch);
    if (index >= 0) {
        const existing = array[index];
        if (isDeepStrictEqual(existing, item)) {
            return text;
        }
        if (ownedKeys && isPlainObject(existing) && isPlainObject(item)) {
            return updateOwnedKeys(text, [arrayKey, index], existing, item,
                typeof ownedKeys === 'function' ? ownedKeys(existing) : ownedKeys);
        }
        return applyEdits(text, modify(text, [arrayKey, index], item, { formattingOptions }));
    }

    const insertAt = position === 'first' ? 0 : array.length;
    return applyEdits(text, modify(text, [arrayKey, insertAt], item, { formattingOptions, isArrayInsertion: true }));
}

/** Writes the owned keys of the object at `path` one by one (each replaced as a whole), leaving its other keys alone */
function updateOwnedKeys(
    text: string,
    path: (string | number)[],
    existing: Record<string, unknown>,
    item: Record<string, unknown>,
    ownedKeys: readonly string[]
): string {
    const formattingOptions = detectFormatting(text);
    const keys = [...new Set([...Object.keys(item), ...ownedKeys])];
    let result = text;
    for (const key of keys) {
        const value = item[key];
        if (value === undefined ? !(key in existing) : isDeepStrictEqual(existing[key], value)) {
            continue;
        }
        result = applyEdits(result, modify(result, [...path, key], value, { formattingOptions }));
    }
    return result;
}

/** Removes every item of the top-level array `arrayKey` that matches `isMatch`; the text is unchanged when none does */
export function removeArrayItems(text: string, arrayKey: string, isMatch: (item: any) => boolean): string {
    const { value } = parseJsonc(text);
    const array: unknown[] = Array.isArray(value?.[arrayKey]) ? value[arrayKey] : [];
    const formattingOptions = detectFormatting(text);
    let result = text;
    // From the end, so the indexes of the items still to remove stay valid
    for (let index = array.length - 1; index >= 0; index--) {
        if (isMatch(array[index])) {
            result = applyEdits(result, modify(result, [arrayKey, index], undefined, { formattingOptions }));
        }
    }
    return result;
}
