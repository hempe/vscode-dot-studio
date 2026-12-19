/**
 * A path as Windows, Explorer and Visual Studio write it: the drive letter in upper case. VS Code's `Uri.fsPath` gives
 * `c:\...`, so paths that come from the opened folder have a lower-case drive. For what the user sees (the clipboard,
 * a location in a form, a command line); comparisons do not need it. Other paths (POSIX, UNC, relative) stay as they are.
 */
export function upperCaseDrive(filePath: string): string {
    return filePath.replace(/^[a-z]:(?=[\\/]|$)/, drive => drive.toUpperCase());
}
