/**
 * A file name as a glob that matches only that name, for the pattern of a `RelativePattern` (its folder is the base). VS Code's glob
 * has no backslash escape: each glob character goes in a bracket of its own (`[[]`, `[]]` - a ']' is literal as the first one in a
 * bracket - `[{]`, `[}]`, `[*]`, `[?]`). Without it, 'App[old].sln' or '{copy}.slnx' never matched itself and its watcher heard nothing.
 */
export function globLiteral(name: string): string {
    return name.replace(/[[\]{}*?]/g, c => `[${c}]`);
}
