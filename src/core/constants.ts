/**
 * Common constants used throughout the .NET extension
 */

/**
 * Directories that should be excluded from scanning and display
 */
export const SKIP_DIRECTORIES = [
    'bin', 'obj', 'node_modules', '.git', '.vs', '.vscode',
    'packages', '.nuget', 'TestResults', 'coverage', 'build'
];

/** Skipped folders that never show, whatever the project includes: tooling output and metadata (build, packages... can hold real project files) */
export const HARD_SKIP_DIRECTORIES = ['bin', 'obj', 'node_modules', '.git', '.vs', '.vscode'];

/**
 * File extensions that should be ignored for file change events
 */
export const SKIP_FILE_EXTENSIONS = [
    '.dll', '.exe', '.pdb', '.cache', '.tmp', '.temp', '.log',
    '.user', '.suo', '.bak', '.swp', '~'
];

/**
 * System directories that should NEVER be accessed
 */
/**
 * Folders the extension never reads: virtual file systems and the operating system's own. Not /tmp, /var,
 * /opt or /root: people keep code there (/var/www, dev containers running as root).
 */
export const SYSTEM_DIRECTORIES = [
    '/proc', '/sys', '/dev', '/run', '/usr', '/lib', '/lib64', '/boot', '/etc'
];

/** The same on Windows (on any drive, any case) and macOS */
const WINDOWS_SYSTEM_DIRECTORIES = ['windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin', 'system volume information'];
const MACOS_SYSTEM_DIRECTORIES = ['/System', '/Library'];

/**
 * A watcher event to ignore: a file in a skipped folder (bin, obj, .git, packages...) below `root`, or a build or editor
 * leftover by its extension. Only the folders below `root` count: the ones above it are where the user keeps the code
 * (~/build/repo, ~/coverage/x, a project in a packages/ folder), and a file outside `root` or without one is judged by its
 * extension only.
 */
export function isExcluded(filePath: string, root?: string): boolean {
    const path = require('path');
    const relPath: string = root ? path.relative(root, filePath) : '';
    const segments = relPath.split(/[\\/]/);
    const below = relPath !== '' && segments[0] !== '..' && !path.isAbsolute(relPath);
    const inSkippedFolder = below && segments.some(segment => SKIP_DIRECTORIES.includes(segment));

    const fileExtension = path.extname(filePath).toLowerCase();
    return inSkippedFolder || SKIP_FILE_EXTENSIONS.includes(fileExtension);
}

/**
 * A solution, project, `Directory.*.props` or `launchSettings.json` file a window-wide watcher saw, to ignore: one in tooling
 * output or metadata below `root` (bin, obj, node_modules, .git, .vs, .vscode), or a leftover by its extension. Folders like
 * build, packages or coverage hold real project files (Nuke's `build/_build.csproj`, a monorepo's `packages/`), and the
 * folders above `root` never count.
 */
export function isExcludedProjectFile(filePath: string, root?: string): boolean {
    const path = require('path');
    const relPath: string = root ? path.relative(root, path.dirname(filePath)) : '';
    const segments = relPath.split(/[\\/]/);
    const below = relPath !== '' && segments[0] !== '..' && !path.isAbsolute(relPath);
    return (below && segments.some(segment => HARD_SKIP_DIRECTORIES.includes(segment)))
        || SKIP_FILE_EXTENSIONS.includes(path.extname(filePath).toLowerCase());
}
/**
 * Check if a directory should be skipped during scanning
 */
export function shouldSkipDirectory(dirName: string): boolean {
    return SKIP_DIRECTORIES.includes(dirName);
}

/**
 * Check if a path is a system directory that should never be accessed
 */
export function isSystemPath(fullPath: string): boolean {
    const normalizedPath = fullPath.replace(/\\/g, '/');
    const under = (dir: string) => normalizedPath.startsWith(dir + '/') || normalizedPath === dir;

    const drive = /^[a-z]:\/([^/]+)/i.exec(normalizedPath);
    if (drive) {
        return WINDOWS_SYSTEM_DIRECTORIES.includes(drive[1].toLowerCase());
    }
    return [...SYSTEM_DIRECTORIES, ...MACOS_SYSTEM_DIRECTORIES].some(under);
}
