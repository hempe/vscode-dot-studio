import * as fs from 'fs';
import * as path from 'path';
import { PackageSource } from '../../types/nuget';
import { xmlAttribute } from './configXml';
import { localSourcePath } from './localSourcePath';
import { findConfig, machineWideConfigFiles, nugetConfigFiles, userConfigDir } from './nugetCredentials';

/** The user config NuGet writes when there is none: nuget.org as the only source */
export const DEFAULT_USER_CONFIG = '<configuration><packageSources><add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" /></packageSources></configuration>';

/**
 * The package sources of NuGet.Config files merged as NuGet merges them (`layers`: their contents, the farthest first: machine-wide,
 * user, then the folders down to the solution's): a later file's `<clear/>` drops every source before it, a source of the same name
 * takes the later address, `<disabledPackageSources>` (with its own `<clear/>`) turns sources off. A layer with `dir` (the folder of its
 * file) has a folder source's relative path resolved against it, as NuGet does.
 */
export function mergeConfigSources(layers: readonly (string | { readonly content: string; readonly dir: string })[]): PackageSource[] {
    let sources: { name: string; url: string }[] = [];
    const disabled = new Map<string, boolean>();
    const elements = (content: string, section: string) =>
        [...(new RegExp(`<${section}\\b[^>]*>([\\s\\S]*?)</${section}>`, 'i').exec(content)?.[1] ?? '').matchAll(/<(clear|add)\b[^>]*>/gi)];
    for (const layer of layers) {
        const { content: text, dir } = typeof layer === 'string' ? { content: layer, dir: undefined } : layer;
        const content = text.replace(/<!--[\s\S]*?-->/g, '');
        for (const element of elements(content, 'packageSources')) {
            if (element[1].toLowerCase() === 'clear') {
                sources = [];
                continue;
            }
            const name = xmlAttribute(element[0], 'key');
            const value = xmlAttribute(element[0], 'value');
            if (!name || !value) {
                continue;
            }
            const url = (dir === undefined ? undefined : localSourcePath(value, dir)) ?? value;
            const known = sources.findIndex(source => source.name.toLowerCase() === name.toLowerCase());
            if (known >= 0) {
                sources[known] = { name, url };
            } else {
                sources.push({ name, url });
            }
        }
        for (const element of elements(content, 'disabledPackageSources')) {
            if (element[1].toLowerCase() === 'clear') {
                disabled.clear();
                continue;
            }
            const name = xmlAttribute(element[0], 'key');
            if (name) {
                disabled.set(name.toLowerCase(), (xmlAttribute(element[0], 'value') ?? '').toLowerCase() === 'true');
            }
        }
    }
    return sources.map(({ name, url }) => ({ name, url, enabled: !disabled.get(name.toLowerCase()), isLocal: !/^https?:\/\//i.test(url) }));
}

/**
 * The sources the NuGet.Config files give for `startDir`, merged as NuGet merges them (machine-wide, user, then the folders down to
 * `startDir`), read synchronously and without `dotnet`; a file that can't be read is left out. For the names the stored feed tokens
 * are handed to `dotnet` under.
 */
export function configuredSourcesSync(startDir: string): PackageSource[] {
    const userConfig = findConfig(userConfigDir());
    const read = (file: string) => {
        try {
            return [{ content: fs.readFileSync(file, 'utf8'), dir: path.dirname(file) }];
        } catch {
            return [];
        }
    };
    return mergeConfigSources([
        ...machineWideConfigFiles().flatMap(read),
        ...(userConfig ? read(userConfig) : [DEFAULT_USER_CONFIG]),
        ...nugetConfigFiles(startDir).filter(file => file !== userConfig).reverse().flatMap(read),
    ]);
}
