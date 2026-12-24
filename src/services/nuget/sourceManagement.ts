import * as fs from 'fs';
import * as path from 'path';
import { execDotnet } from './dotnetCli';
import { machineWideConfigFiles, nugetConfigFiles, userConfigDir } from './nugetCredentials';
import { configStartDir } from './feedAuth';
import { PackageBrowseService } from './packageBrowseService';
import { NuGetV3Service } from './nugetV3Service';
import { ManagedSource } from '../../types/nuget';
import { decodeXml } from './configXml';
import { t } from '../../core/i18n';

/** The first of the config files (closest first, as NuGet reads them) that adds a source with this name to `packageSources` */
export function definingFile(files: readonly { path: string; content: string }[], name: string): string | undefined {
    for (const file of files) {
        const section = /<packageSources\b[^>]*>([\s\S]*?)<\/packageSources\s*>/i.exec(file.content.replace(/<!--[\s\S]*?-->/g, ''));
        const found = section && [...section[1].matchAll(/<add\b([^>]*?)\/?>/gi)].some(add => {
            const key = /\bkey\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(add[1]);
            return !!key && decodeXml(key[1] ?? key[2]).toLowerCase() === name.toLowerCase();
        });
        if (found) {
            return file.path;
        }
    }
    return undefined;
}

/** Why a new source cannot be added, or undefined */
export function sourceProblem(name: string, url: string, existing: readonly string[]): string | undefined {
    if (!name.trim()) {
        return 'Enter a name';
    }
    if (existing.some(known => known.toLowerCase() === name.trim().toLowerCase())) {
        return `A source named ${name.trim()} exists`;
    }
    if (!url.trim()) {
        return 'Enter the address of the feed (an https:// URL to its index.json, or a folder)';
    }
    // A folder as Visual Studio takes one, whatever system this is (the config may be shared): C:\, \\server\share, /srv, file:///
    const address = url.trim();
    const fullPath = path.win32.isAbsolute(address) || path.posix.isAbsolute(address) || /^file:\/\//i.test(address);
    return /^https?:\/\//i.test(address) || fullPath ? undefined : 'Use an https:// URL or the full path of a folder';
}

export type SourceLocation = 'user' | 'solution';

/** `dotnet nuget add source`; `configFile` undefined: the user's NuGet.Config */
export function addSourceArgs(name: string, url: string, configFile?: string): string[] {
    return ['nuget', 'add', 'source', url.trim(), '--name', name.trim(), ...(configFile ? ['--configfile', configFile] : [])];
}

export function removeSourceArgs(name: string, configFile?: string): string[] {
    return ['nuget', 'remove', 'source', name, ...(configFile ? ['--configfile', configFile] : [])];
}

/** Enabling and disabling go to the config that adds the source (its disabledPackageSources), as dotnet and NuGet do */
export function enableSourceArgs(name: string, enabled: boolean, configFile?: string): string[] {
    return ['nuget', enabled ? 'enable' : 'disable', 'source', name, ...(configFile ? ['--configfile', configFile] : [])];
}

/** The sources as `dotnet nuget list source` reports them, with the config file that adds each (the machine-wide ones last, as NuGet reads them) */
export async function listManagedSources(startDir = configStartDir()): Promise<ManagedSource[]> {
    const files = [...nugetConfigFiles(startDir), ...machineWideConfigFiles()].map(file => {
        try {
            return { path: file, content: fs.readFileSync(file, 'utf8') };
        } catch {
            return { path: file, content: '' };
        }
    });
    return (await PackageBrowseService.getPackageSources()).map(source => ({
        name: source.name, url: source.url, enabled: source.enabled, file: definingFile(files, source.name),
    }));
}

async function run(args: string[], cwd: string): Promise<void> {
    try {
        await execDotnet(args, { cwd, timeout: 60000 });
        PackageBrowseService.invalidateSources();
    } catch (error) {
        const output = error as { stdout?: string; stderr?: string; message?: string };
        throw new Error((output.stderr || output.stdout || output.message || 'dotnet nuget failed').trim().split(/\r?\n/).slice(-3).join(' '));
    }
}

/** Adds a source to the user's NuGet.Config, or to `nuget.config` next to the solution (created when missing) */
export async function addSource(name: string, url: string, location: SourceLocation, startDir = configStartDir()): Promise<void> {
    // Named for the user's config too: without --configfile dotnet writes into the solution's nuget.config when that one has <clear />
    const configFile = location === 'solution' ? path.join(startDir, 'nuget.config') : path.join(userConfigDir(), 'NuGet.Config');
    if (!fs.existsSync(configFile)) {
        fs.mkdirSync(path.dirname(configFile), { recursive: true });
        fs.writeFileSync(configFile, '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n</configuration>\n');
    }
    await run(addSourceArgs(name, url, configFile), startDir);
    await NuGetV3Service.clearCaches();
}

/**
 * Removes the source from the config file that adds it. A machine-wide config that cannot be written is refused with the reason,
 * and a removal after which the source is still listed (`dotnet nuget remove source` reports success for a source it did not
 * remove: one of a file it does not know) is an error, not silence (#41).
 */
export async function removeSource(name: string, startDir = configStartDir()): Promise<void> {
    const sources = await listManagedSources(startDir);
    const file = sources.find(source => source.name === name)?.file;
    if (file && machineWideConfigFiles().includes(file) && !writable(file)) {
        throw new Error(t('{0} is defined in {1}, a machine-wide NuGet config: removing it there needs administrator rights.', name, file));
    }
    await run(removeSourceArgs(name, file), startDir);
    await NuGetV3Service.clearCaches();
    const left = (await listManagedSources(startDir)).find(source => source.name === name);
    if (left) {
        throw new Error(!file
            ? t('{0} is still a package source: dotnet nuget did not find the NuGet config that defines it.', name)
            : !left.file || left.file === file
                ? t('{0} is still a package source: it was not removed from {1}.', name, file)
                : t('{0} was removed from {1}, and {2} defines it too.', name, file, left.file));
    }
}

function writable(file: string): boolean {
    try {
        fs.accessSync(file, fs.constants.W_OK);
        return true;
    } catch {
        return false;
    }
}

/**
 * Enables or disables the source in the config file that adds it (the file the Sources tab shows), named with --configfile
 * rather than left to dotnet's choice, as for Add. A machine-wide config that cannot be written is refused with the reason.
 */
export async function setSourceEnabled(name: string, enabled: boolean, startDir = configStartDir()): Promise<void> {
    const file = (await listManagedSources(startDir)).find(source => source.name === name)?.file;
    if (file && machineWideConfigFiles().includes(file) && !writable(file)) {
        throw new Error(t('{0} is defined in {1}, a machine-wide NuGet config: changing it there needs administrator rights.', name, file));
    }
    await run(enableSourceArgs(name, enabled, file), startDir);
    await NuGetV3Service.clearCaches();
}
