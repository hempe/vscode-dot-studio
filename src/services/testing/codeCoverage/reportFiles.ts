import { matchesMsBuildGlob } from '../../shared/msbuildGlob';

/**
 * Which files of `shinobi.tests.coverageReports` VS Code's file watcher is asked about: the glob's file name anywhere; the
 * whole glob is checked by isCoverageReport. (VS Code's own matching is not needed, and a watcher on the file name keeps
 * working for folders that existed before.)
 */
export function reportWatchGlob(glob: string): string {
    const name = glob.split(/[\\/]/).pop() ?? glob;
    return `**/${name}`;
}

/**
 * The first folder of the glob that has no wildcards (`TestResults`). VS Code's watcher reported no file in a folder
 * created inside a new folder at once (`TestResults/<guid>/` after a script deleted `TestResults`; VS Code 1.150, Linux), so
 * a new folder of this name is searched for reports for a while.
 */
export function reportFolderName(glob: string): string | undefined {
    return glob.split(/[\\/]/).slice(0, -1).find(segment => segment !== '' && !/[*?[\]{}!]/.test(segment));
}

/** Whether a file (its path in the workspace folder) is one the setting's glob names (`*`, `**`, `?`; case counts) */
export function isCoverageReport(relativePath: string, glob: string): boolean {
    return matchesMsBuildGlob(relativePath, glob, false);
}
