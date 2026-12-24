import { PackageDependency } from '../../types/nuget';
import { decodeXml, xmlAttribute } from './configXml';

/** What a package's `.nuspec` says about it (the metadata the NuGet manager shows) */
export interface Nuspec {
    readonly id: string;
    /** Normalized as NuGet names its folders: `1.0` is `1.0.0`, no build metadata */
    readonly version: string;
    readonly title?: string;
    readonly description?: string;
    readonly authors: string[];
    readonly tags: string[];
    readonly projectUrl?: string;
    /** `<licenseUrl>`, or for a license expression its page on licenses.nuget.org */
    readonly licenseUrl?: string;
    /** The icon's file in the package (`<icon>`), with forward slashes */
    readonly icon?: string;
    /** The old `<iconUrl>` */
    readonly iconUrl?: string;
    /** The README's file in the package (`<readme>`), with forward slashes */
    readonly readme?: string;
    readonly packageTypes: string[];
    /** Every dependency of every target framework group */
    readonly dependencies: PackageDependency[];
}

/** A version as NuGet normalizes it: three parts at least (`1.0` → `1.0.0`), a zero fourth part dropped, no leading zeros, no `+metadata` */
export function normalizeVersion(version: string): string {
    const [withoutMetadata] = version.trim().split('+');
    const dash = withoutMetadata.indexOf('-');
    const release = dash < 0 ? withoutMetadata : withoutMetadata.slice(0, dash);
    const label = dash < 0 ? '' : withoutMetadata.slice(dash);
    const parts = release.split('.').map(part => /^\d+$/.test(part) ? String(Number(part)) : part);
    while (parts.length < 3) {
        parts.push('0');
    }
    if (parts.length === 4 && parts[3] === '0') {
        parts.pop();
    }
    return parts.join('.') + label;
}

const element = (xml: string, name: string): string | undefined => {
    const match = new RegExp(`<${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${name}\\s*>)`, 'i').exec(xml);
    const value = match?.[1] === undefined ? undefined : decodeXml(match[1]).trim();
    return value || undefined;
};

const path = (value: string | undefined) => value?.replace(/\\/g, '/').replace(/^\.?\//, '');

/** The metadata of a `.nuspec`; undefined when it has no id or version */
export function parseNuspec(xml: string): Nuspec | undefined {
    const metadata = /<metadata\b[^>]*>([\s\S]*?)<\/metadata\s*>/i.exec(xml.replace(/<!--[\s\S]*?-->/g, ''))?.[1];
    if (!metadata) {
        return undefined;
    }
    const id = element(metadata, 'id');
    const version = element(metadata, 'version');
    if (!id || !version) {
        return undefined;
    }
    const dependencies = /<dependencies\b[^>]*>([\s\S]*?)<\/dependencies\s*>/i.exec(metadata)?.[1] ?? '';
    const license = /<license\b([^>]*)>([\s\S]*?)<\/license\s*>/i.exec(metadata);
    const expression = license && /expression/i.test(xmlAttribute(`<license ${license[1]}>`, 'type') ?? '') ? decodeXml(license[2]).trim() : undefined;
    const licenseUrl = element(metadata, 'licenseUrl') ?? (expression ? `https://licenses.nuget.org/${encodeURIComponent(expression)}` : undefined);
    const spec: Nuspec = {
        id,
        version: normalizeVersion(version),
        title: element(metadata, 'title'),
        description: element(metadata, 'description') ?? element(metadata, 'summary'),
        authors: (element(metadata, 'authors') ?? '').split(',').map(author => author.trim()).filter(Boolean),
        tags: (element(metadata, 'tags') ?? '').split(/[\s,;]+/).filter(Boolean),
        projectUrl: element(metadata, 'projectUrl'),
        licenseUrl,
        icon: path(element(metadata, 'icon')),
        iconUrl: element(metadata, 'iconUrl'),
        readme: path(element(metadata, 'readme')),
        packageTypes: [...metadata.matchAll(/<packageType\b[^>]*>/gi)].map(type => xmlAttribute(type[0], 'name') ?? '').filter(Boolean),
        dependencies: [...dependencies.matchAll(/<dependency\b[^>]*>/gi)]
            .map(dependency => ({ id: xmlAttribute(dependency[0], 'id') ?? '', range: xmlAttribute(dependency[0], 'version') ?? '' }))
            .filter(dependency => dependency.id),
    };
    // Only what the package has: no keys with undefined
    return Object.fromEntries(Object.entries(spec).filter(([, value]) => value !== undefined)) as unknown as Nuspec;
}
