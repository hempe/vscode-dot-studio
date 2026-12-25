/** Whether file paths on this platform compare without case (Windows and macOS file systems do by default) */
export function pathsIgnoreCase(platform: NodeJS.Platform = process.platform): boolean {
    return platform !== 'linux';
}

/**
 * Whether a path matches an MSBuild item wildcard (`Include`/`Exclude`): `?` is one character and `*` any characters within one
 * folder or file name, `**` as a whole segment any number of folders (none too); `\` and `/` both separate. Everything else is
 * literal, as in MSBuild (no braces, character classes or negation), and a leading dot needs no special pattern. Both levels
 * use the greedy wildcard walk (back to the last star on a mismatch), so the time stays at most pattern length x path length
 * whatever the pattern: no regular expression that could backtrack exponentially.
 */
export function matchesMsBuildGlob(filePath: string, pattern: string, ignoreCase: boolean): boolean {
    const fold = (text: string) => ignoreCase ? text.toLowerCase() : text;
    const pathSegments = fold(filePath).split(/[\\/]/);
    const patternSegments = fold(pattern).split(/[\\/]/).filter((segment, i, all) => !(segment === '**' && all[i - 1] === '**'));
    return wildcardMatch(patternSegments, pathSegments, segment => segment === '**', (wanted, actual) =>
        wildcardMatch([...wanted], [...actual], char => char === '*', (p, c) => p === '?' ? c !== '/' : p === c));
}

/** Greedy wildcard match of a sequence: `isStar` items match any run (none too), the others one item each via `matchOne` */
function wildcardMatch<T>(pattern: readonly T[], items: readonly T[], isStar: (item: T) => boolean, matchOne: (wanted: T, actual: T) => boolean): boolean {
    let p = 0;
    let i = 0;
    let starAt = -1;
    let resumeAt = 0;
    while (i < items.length) {
        if (p < pattern.length && isStar(pattern[p])) {
            starAt = p++;
            resumeAt = i;
        } else if (p < pattern.length && matchOne(pattern[p], items[i])) {
            p++;
            i++;
        } else if (starAt >= 0) {
            p = starAt + 1;
            i = ++resumeAt;
        } else {
            return false;
        }
    }
    while (p < pattern.length && isStar(pattern[p])) {
        p++;
    }
    return p === pattern.length;
}
