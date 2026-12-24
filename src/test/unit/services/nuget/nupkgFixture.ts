import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

/** A zip as NuGet writes one: local headers, the central directory, the end record (deflated unless `store`) */
export function zip(files: { name: string; data: string | Buffer; store?: boolean }[]): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const raw = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
        const data = file.store ? raw : zlib.deflateRawSync(raw);
        const name = Buffer.from(file.name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(file.store ? 0 : 8, 8);
        local.writeUInt32LE(zlib.crc32(raw), 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(name.length, 26);
        // An extra field in the local header that the central one does not have
        local.writeUInt16LE(4, 28);
        const extra = Buffer.from([1, 2, 3, 4]);
        locals.push(local, name, extra, data);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(file.store ? 0 : 8, 10);
        central.writeUInt32LE(zlib.crc32(raw), 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);
        offset += local.length + name.length + extra.length + data.length;
    }
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...centrals, end]);
}

export interface FixturePackage {
    id: string;
    version: string;
    description?: string;
    authors?: string;
    tags?: string;
    title?: string;
    /** Extra XML inside <metadata> */
    metadata?: string;
    /** Files in the package besides the nuspec */
    files?: { name: string; data: string | Buffer }[];
}

/** The nuspec of a fixture package */
export function nuspec(pkg: FixturePackage): string {
    return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">
  <metadata>
    <id>${pkg.id}</id>
    <version>${pkg.version}</version>
    ${pkg.title ? `<title>${pkg.title}</title>` : ''}
    <authors>${pkg.authors ?? 'Fixture Author'}</authors>
    <description>${pkg.description ?? `The package ${pkg.id}`}</description>
    ${pkg.tags ? `<tags>${pkg.tags}</tags>` : ''}
    ${pkg.metadata ?? ''}
  </metadata>
</package>`;
}

export function nupkg(pkg: FixturePackage): Buffer {
    return zip([
        { name: '_rels/.rels', data: '<Relationships/>' },
        { name: `${pkg.id}.nuspec`, data: nuspec(pkg) },
        { name: 'lib/net8.0/_._', data: '' },
        ...(pkg.files ?? []),
    ]);
}

/** Writes the package as `<dir>/<id>.<version>.nupkg` (flat) or `<dir>/<id>/<version>/<id>.<version>.nupkg` (hierarchical, lower case) */
export function writePackage(dir: string, pkg: FixturePackage, layout: 'flat' | 'hierarchical' = 'flat'): string {
    const id = layout === 'hierarchical' ? pkg.id.toLowerCase() : pkg.id;
    const version = layout === 'hierarchical' ? pkg.version.toLowerCase() : pkg.version;
    const folder = layout === 'hierarchical' ? path.join(dir, id, version) : dir;
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, `${id}.${version}.nupkg`);
    fs.writeFileSync(file, nupkg(pkg));
    if (layout === 'hierarchical') {
        fs.writeFileSync(`${file}.sha512`, 'hash');
        fs.writeFileSync(path.join(folder, `${id}.nuspec`), nuspec(pkg));
    }
    return file;
}

/** A 1x1 PNG */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
