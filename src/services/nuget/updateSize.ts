import { isBlockedVersion, isNewerVersion, newestAllowed } from './versionRange';
import { changeSize, UpdateSize, withinSize } from '../../types/updateSize';

export type { UpdateSize } from '../../types/updateSize';

/** The size of the update from the written version to `to` (#171); undefined when `to` is not newer or the written version is not known */
export function updateSize(from: string, to: string): UpdateSize | undefined {
    return isNewerVersion(from, to) ? changeSize(from, to) : undefined;
}

/** Whether going from the written version to `version` is a newer version of at most that size (a patch only, up to a minor, any) */
export function withinUpdateSize(from: string, version: string, size: UpdateSize): boolean {
    return isNewerVersion(from, version) && withinSize(from, version, size);
}

/** The newest version of at most that size inside the range the project writes; undefined for a blocked version or none newer */
export function newestWithin(written: string, versions: readonly string[] | undefined, includePrerelease: boolean, size: UpdateSize): string | undefined {
    if (isBlockedVersion(written)) {
        return undefined;
    }
    return newestAllowed(written, (versions ?? []).filter(version => withinUpdateSize(written, version, size)), includePrerelease);
}
