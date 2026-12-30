import * as path from 'path';
import { applyEdits, modify } from 'jsonc-parser';
import { detectFormatting, parseJsonc, stripBom } from '../../../core/jsonc';

// The .NET SDK a solution builds with: `dotnet --list-sdks` and the `sdk` section of global.json (#176). Pure: no vscode, no files.

/** An installed SDK, as `dotnet --list-sdks` lists it */
export interface InstalledSdk {
    readonly version: string;
    /** Its `sdk` folder */
    readonly folder: string;
}

/** global.json's `sdk.rollForward` values (https://learn.microsoft.com/dotnet/core/tools/global-json#rollforward) */
export const ROLL_FORWARD = ['patch', 'feature', 'minor', 'major', 'latestPatch', 'latestFeature', 'latestMinor', 'latestMajor', 'disable'] as const;
export type RollForward = typeof ROLL_FORWARD[number];

/** What a global.json pins: its `sdk.version` and `sdk.rollForward`, when it has them */
export interface SdkPin {
    readonly version?: string;
    readonly rollForward?: string;
}

/** `dotnet --list-sdks`: one `10.0.114 [/usr/share/dotnet/sdk]` per line, oldest first; newest first here */
export function parseListSdks(output: string): InstalledSdk[] {
    const sdks: InstalledSdk[] = [];
    for (const line of output.split(/\r?\n/)) {
        const match = /^\s*(\d+\.\d+\.\d+\S*)\s+\[(.+)\]\s*$/.exec(line);
        if (match) {
            sdks.push({ version: match[1], folder: match[2] });
        }
    }
    return sdks.sort((a, b) => compareSdkVersions(b.version, a.version));
}

/** Orders SDK versions as dotnet does: by their numbers, a preview before its release */
export function compareSdkVersions(a: string, b: string): number {
    const [coreA, preA] = splitVersion(a);
    const [coreB, preB] = splitVersion(b);
    for (let i = 0; i < Math.max(coreA.length, coreB.length); i++) {
        const diff = (coreA[i] ?? 0) - (coreB[i] ?? 0);
        if (diff !== 0) {
            return diff;
        }
    }
    if (preA === preB) {
        return 0;
    }
    if (!preA) {
        return 1;
    }
    if (!preB) {
        return -1;
    }
    return preA.localeCompare(preB, undefined, { numeric: true });
}

function splitVersion(version: string): [number[], string] {
    const dash = version.indexOf('-');
    const core = dash < 0 ? version : version.slice(0, dash);
    return [core.split('.').map(part => Number(part) || 0), dash < 0 ? '' : version.slice(dash + 1)];
}

/**
 * The global.json dotnet uses for a folder: the first one in it or a folder above it (dotnet looks upward from the working folder),
 * or undefined
 */
export function findGlobalJson(folder: string, exists: (file: string) => boolean): string | undefined {
    let current = path.resolve(folder);
    for (;;) {
        const candidate = path.join(current, 'global.json');
        if (exists(candidate)) {
            return candidate;
        }
        const parent = path.dirname(current);
        if (parent === current) {
            return undefined;
        }
        current = parent;
    }
}

/** The pin of a global.json's text; undefined when the text is no JSON object */
export function readSdkPin(text: string): SdkPin | undefined {
    const { value, errors } = parseJsonc(text);
    if (errors.length > 0 || typeof value !== 'object' || value === null || Array.isArray(value)) {
        return undefined;
    }
    const sdk = value.sdk;
    if (typeof sdk !== 'object' || sdk === null) {
        return {};
    }
    return {
        ...(typeof sdk.version === 'string' ? { version: sdk.version } : {}),
        ...(typeof sdk.rollForward === 'string' ? { rollForward: sdk.rollForward } : {}),
    };
}

/**
 * global.json's text with `sdk.version` and `sdk.rollForward` set; the rest of the file (comments, other settings such as
 * `msbuild-sdks` or `test.runner`, `allowPrerelease`) stays. Without a file (`text` undefined) a new one with only the pin
 */
export function pinSdk(text: string | undefined, version: string, rollForward: RollForward): string {
    if (text === undefined || !stripBom(text).trim()) {
        return JSON.stringify({ sdk: { version, rollForward } }, null, 2) + '\n';
    }
    const formattingOptions = detectFormatting(text);
    const withVersion = applyEdits(text, modify(text, ['sdk', 'version'], version, { formattingOptions }));
    return applyEdits(withVersion, modify(withVersion, ['sdk', 'rollForward'], rollForward, { formattingOptions }));
}

/**
 * global.json's text without the pin (`sdk.version`, `sdk.rollForward`); the `sdk` section goes when nothing else is in it.
 * undefined when nothing else is left in the file: then the file can go
 */
export function clearSdkPin(text: string): string | undefined {
    const formattingOptions = detectFormatting(text);
    let result = text;
    for (const key of ['version', 'rollForward']) {
        result = applyEdits(result, modify(result, ['sdk', key], undefined, { formattingOptions }));
    }
    const value = parseJsonc(result).value;
    if (value && typeof value.sdk === 'object' && value.sdk !== null && Object.keys(value.sdk).length === 0) {
        result = applyEdits(result, modify(result, ['sdk'], undefined, { formattingOptions }));
    }
    const rest = parseJsonc(result).value;
    const hasComments = /\/\/|\/\*/.test(result);
    return rest && typeof rest === 'object' && Object.keys(rest).length === 0 && !hasComments ? undefined : result;
}
