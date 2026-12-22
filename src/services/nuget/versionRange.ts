import { VersionUtils } from '../shared/versionUtils';

/**
 * NuGet version ranges as a package reference writes them (`Version="[1.2.3]"`, `"[1.0,2.0)"`), for what Visual Studio
 * does with them: the Updates tab offers only versions inside the range (NuGet's UpdatePackageFeed filters by the
 * reference's allowed versions), and an exact version (`[1.2.3]`) gets no update at all: "Block updates" writes one.
 * No vscode or Node imports: the webview uses it too.
 */
export interface VersionRange {
    readonly min?: string;
    readonly minInclusive: boolean;
    readonly max?: string;
    readonly maxInclusive: boolean;
}

const versionText = /^\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** The range of a bracketed version (`[1.0,2.0)`, `[1.2.3]`, `(,2.0]`); undefined for a plain version, a property or a wildcard */
export function parseVersionRange(text: string | undefined): VersionRange | undefined {
    const match = /^\s*([[(])\s*([^,\])]*?)\s*(?:(,)\s*([^\])]*?)\s*)?([\])])\s*$/.exec(text ?? '');
    if (!match) {
        return undefined;
    }
    const [, open, first, comma, second, close] = match;
    const valid = (version: string) => version === '' || versionText.test(version);
    if (!valid(first) || !valid(second ?? '')) {
        return undefined;
    }
    if (!comma) {
        // [1.2.3] is the exact version; (1.2.3) is not a range
        return open === '[' && close === ']' && first ? { min: first, minInclusive: true, max: first, maxInclusive: true } : undefined;
    }
    return {
        ...(first ? { min: first } : {}), minInclusive: open === '[',
        ...(second ? { max: second } : {}), maxInclusive: close === ']',
    };
}

/** An exact version (`[1.2.3]` or `[1.2.3, 1.2.3]`): Visual Studio offers no update, the package is blocked */
export function isBlockedVersion(text: string | undefined): boolean {
    const range = parseVersionRange(text);
    return !!range?.min && !!range.max && range.minInclusive && range.maxInclusive && VersionUtils.compare(range.min, range.max) === 0;
}

/** A range with an upper bound that is not exact (`[1.0,2.0)`): updates stay inside it */
export function isConstrainedVersion(text: string | undefined): boolean {
    const range = parseVersionRange(text);
    return !!range?.max && !isBlockedVersion(text);
}

/** Whether the reference's version (plain: that version and up) lets the package go to `version` */
export function allowsVersion(text: string | undefined, version: string): boolean {
    const range = parseVersionRange(text);
    if (!range) {
        return true;
    }
    // VersionUtils.compare sorts the newest first: below 0 when the first is the higher
    const above = (a: string, b: string) => VersionUtils.compare(a, b) < 0;
    const equal = (a: string, b: string) => VersionUtils.compare(a, b) === 0;
    if (range.min && !(above(version, range.min) || (range.minInclusive && equal(version, range.min)))) {
        return false;
    }
    if (range.max && !(above(range.max, version) || (range.maxInclusive && equal(version, range.max)))) {
        return false;
    }
    return true;
}

/** The versions the reference allows (all of them for a plain version) */
export function allowedVersions(text: string | undefined, versions: readonly string[]): string[] {
    return versions.filter(version => allowsVersion(text, version));
}

/** The newest version the reference allows; undefined when it allows none of them */
export function newestAllowed(text: string | undefined, versions: readonly string[] | undefined, includePrerelease: boolean): string | undefined {
    return allowedVersions(text, (versions ?? []).filter(VersionUtils.includePrerelease(includePrerelease))).sort(VersionUtils.compare)[0];
}

/** The version a range stands for (its lower bound, else its upper one); a plain version as it is */
export function baseVersion(text: string): string {
    const range = parseVersionRange(text);
    return range ? (range.min ?? range.max ?? text) : text.trim();
}

/** What Block updates writes: the exact version, `[1.2.3]` */
export const blockedVersion = (version: string) => `[${baseVersion(version)}]`;

/** Whether `to` is a newer version than `from` */
export const isNewerVersion = (from: string, to: string) => VersionUtils.isOutdated(from, to);

/** Sort order for versions, the newest first */
export const compareNewestFirst = (a: string, b: string) => VersionUtils.compare(a, b);
