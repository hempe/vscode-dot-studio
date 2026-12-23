import * as path from 'path';
import { fileURLToPath } from 'url';

/**
 * The folder of a local package source, or undefined for an http(s) source: a `file:` URL, a full Windows path (`C:\`, `\\server\share`)
 * or POSIX path as it is, a relative path resolved against `configDir` (the folder of the NuGet.Config that names it, as NuGet does)
 */
export function localSourcePath(source: string, configDir?: string): string | undefined {
    const value = source.trim();
    if (/^https?:\/\//i.test(value)) {
        return undefined;
    }
    if (/^file:/i.test(value)) {
        try {
            return path.normalize(fileURLToPath(value));
        } catch {
            return undefined;
        }
    }
    if (/^[A-Za-z]:[\\/]/.test(value) || /^[\\/]{2}/.test(value) || path.isAbsolute(value)) {
        return value;
    }
    return path.resolve(configDir ?? process.cwd(), value);
}
