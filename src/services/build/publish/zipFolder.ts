import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

let table: Uint32Array | undefined;

/** CRC-32 (IEEE) as zip stores it */
export function crc32(data: Buffer): number {
    if (!table) {
        table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) {
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            }
            table[n] = c >>> 0;
        }
    }
    let crc = 0xffffffff;
    for (const byte of data) {
        crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

async function filesOf(dir: string, prefix = ''): Promise<string[]> {
    const entries = await fs.promises.readdir(path.join(dir, prefix), { withFileTypes: true });
    const nested = await Promise.all(entries.map(entry => {
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        return entry.isDirectory() ? filesOf(dir, relative) : Promise.resolve(entry.isFile() ? [relative] : []);
    }));
    return nested.flat();
}

/** MS-DOS time and date of a file's modification time (zip's format) */
function dosTime(date: Date): { time: number; day: number } {
    return {
        time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
        day: ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
}

/**
 * The files of a folder (not the folder itself) as a zip, what App Service's zip deploy takes: deflated, UTF-8 names with
 * forward slashes, the files' times (Kudu copies only files whose time changed). No Zip64: Kudu takes 2 GB at most.
 */
export async function zipFolder(dir: string): Promise<Buffer> {
    const locals: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const name of (await filesOf(dir)).sort()) {
        const file = path.join(dir, ...name.split('/'));
        const [data, stat] = await Promise.all([fs.promises.readFile(file), fs.promises.stat(file)]);
        const compressed = zlib.deflateRawSync(data);
        const stored = compressed.length >= data.length;
        const body = stored ? data : compressed;
        const nameBytes = Buffer.from(name, 'utf8');
        const { time, day } = dosTime(stat.mtime);
        const crc = crc32(data);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(stored ? 0 : 8, 8);
        local.writeUInt16LE(time, 10);
        local.writeUInt16LE(day, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        locals.push(local, nameBytes, body);

        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(20, 4);
        entry.writeUInt16LE(20, 6);
        entry.writeUInt16LE(0x0800, 8);
        entry.writeUInt16LE(stored ? 0 : 8, 10);
        entry.writeUInt16LE(time, 12);
        entry.writeUInt16LE(day, 14);
        entry.writeUInt32LE(crc, 16);
        entry.writeUInt32LE(body.length, 20);
        entry.writeUInt32LE(data.length, 24);
        entry.writeUInt16LE(nameBytes.length, 28);
        entry.writeUInt32LE(offset, 42);
        central.push(entry, nameBytes);
        offset += 30 + nameBytes.length + body.length;
    }
    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(central.length / 2, 8);
    end.writeUInt16LE(central.length / 2, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, ...central, end]);
}
