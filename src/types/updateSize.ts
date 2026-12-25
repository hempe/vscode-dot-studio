/**
 * The size of a package update (#171): a patch keeps the major and minor version (1.2.3 -> 1.2.4, also 1.2.3 -> 1.2.3.1 and a
 * prerelease -> its release), a minor keeps the major one (1.2.3 -> 1.3.0), a major changes it (1.2.3 -> 2.0.0).
 * Shared by the NuGet manager's webview and the extension host: no imports.
 */
export type UpdateSize = 'patch' | 'minor' | 'major';

/** The sizes from the smallest; an update of a size is also inside every larger one */
export const UPDATE_SIZES: readonly UpdateSize[] = ['patch', 'minor', 'major'];

/** Major and minor number of a version (a range `[1.2.3, )` counts as its lower bound); undefined when it does not start with a number */
function majorMinor(version: string): [number, number] | undefined {
    const numbers = version.trim().replace(/^[[(]\s*/, '').split(/[\s,\])+-]/)[0];
    if (!/^\d/.test(numbers)) {
        return undefined;
    }
    const [major, minor] = numbers.split('.').map(part => parseInt(part, 10));
    return [major, Number.isNaN(minor) || minor === undefined ? 0 : minor];
}

/** Which number an update from `from` to the newer `to` changes; undefined when either is not a version */
export function changeSize(from: string, to: string): UpdateSize | undefined {
    const a = majorMinor(from);
    const b = majorMinor(to);
    if (!a || !b) {
        return undefined;
    }
    return a[0] !== b[0] ? 'major' : a[1] !== b[1] ? 'minor' : 'patch';
}

/** Whether going from `from` to the newer `version` is at most of that size */
export function withinSize(from: string, version: string, size: UpdateSize): boolean {
    const found = changeSize(from, version);
    return !!found && UPDATE_SIZES.indexOf(found) <= UPDATE_SIZES.indexOf(size);
}
