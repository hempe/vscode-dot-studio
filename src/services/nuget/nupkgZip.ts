import * as fs from 'fs';
import * as zlib from 'zlib';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
/** The end record (22 bytes) and the longest zip comment after it */
const TAIL = 22 + 0xffff;
/** An entry larger than this is not read (an icon or a README of a package; not its assemblies) */
const DEFAULT_MAX = 16 * 1024 * 1024;

interface CentralEntry { name: string; method: number; size: number; uncompressed: number; localOffset: number }

/** Where the central directory is, from the end of the zip (`tail`: its last bytes, starting at `tailStart`), or undefined when it is no zip */
function endRecord(tail: Buffer, tailStart: number, total: number): { count: number; offset: number; size: number } | undefined {
    // The end record is the last 22 bytes, unless the zip has a comment after it
    for (let at = tail.length - 22; at >= 0; at--) {
        if (tail.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) {
            const record = { count: tail.readUInt16LE(at + 10), size: tail.readUInt32LE(at + 12), offset: tail.readUInt32LE(at + 16) };
            return record.offset + record.size <= Math.max(total, tailStart) ? record : undefined;
        }
    }
    return undefined;
}

function centralEntries(directory: Buffer, count: number): CentralEntry[] {
    const entries: CentralEntry[] = [];
    let at = 0;
    for (let i = 0; i < count && at + 46 <= directory.length && directory.readUInt32LE(at) === CENTRAL_ENTRY; i++) {
        const nameLength = directory.readUInt16LE(at + 28);
        entries.push({
            method: directory.readUInt16LE(at + 10),
            size: directory.readUInt32LE(at + 20),
            uncompressed: directory.readUInt32LE(at + 24),
            localOffset: directory.readUInt32LE(at + 42),
            name: directory.toString('utf8', at + 46, at + 46 + nameLength),
        });
        at += 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32);
    }
    return entries;
}

const readable = (entry: CentralEntry, wanted: (name: string) => boolean, maxBytes: number) =>
    wanted(entry.name) && entry.size <= maxBytes && entry.uncompressed <= maxBytes && (entry.method === 0 || entry.method === 8);

/** Where the entry's data starts, from its local header (whose name and extra field can differ in length from the central one's) */
const dataStart = (entry: CentralEntry, header: Buffer): number | undefined =>
    header.length < 30 || header.readUInt32LE(0) !== LOCAL_HEADER ? undefined : entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);

function inflated(entry: CentralEntry, data: Buffer, maxBytes: number): Buffer | undefined {
    try {
        return entry.method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: maxBytes }) : data;
    } catch {
        return undefined; // a broken entry: as if it were not there
    }
}

/**
 * The entries of a zip (a `.nupkg`) whose names `wanted` accepts, by their names in the zip. Entries larger than `maxBytes` are left out;
 * bytes that are no zip give none.
 */
export function readZipEntries(zip: Buffer, wanted: (name: string) => boolean, maxBytes = DEFAULT_MAX): Map<string, Buffer> {
    const found = new Map<string, Buffer>();
    try {
        const tailStart = Math.max(0, zip.length - TAIL);
        const end = endRecord(zip.subarray(tailStart), tailStart, zip.length);
        if (!end) {
            return found;
        }
        for (const entry of centralEntries(zip.subarray(end.offset, end.offset + end.size), end.count)) {
            const start = readable(entry, wanted, maxBytes) ? dataStart(entry, zip.subarray(entry.localOffset, entry.localOffset + 30)) : undefined;
            const data = start === undefined ? undefined : inflated(entry, zip.subarray(start, start + entry.size), maxBytes);
            if (data) {
                found.set(entry.name, data);
            }
        }
    } catch {
        // a truncated zip: what was read so far
    }
    return found;
}

/** As `readZipEntries`, from a file: only its end, its central directory and the wanted entries are read */
export async function readZipFileEntries(file: string, wanted: (name: string) => boolean, maxBytes = DEFAULT_MAX): Promise<Map<string, Buffer>> {
    const found = new Map<string, Buffer>();
    let handle: fs.promises.FileHandle | undefined;
    try {
        handle = await fs.promises.open(file, 'r');
        const opened = handle;
        const { size } = await opened.stat();
        const read = async (offset: number, length: number) => {
            const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - offset)));
            const { bytesRead } = await opened.read(buffer, 0, buffer.length, offset);
            return buffer.subarray(0, bytesRead);
        };
        const tailStart = Math.max(0, size - TAIL);
        const end = endRecord(await read(tailStart, size - tailStart), tailStart, size);
        if (!end) {
            return found;
        }
        for (const entry of centralEntries(await read(end.offset, end.size), end.count)) {
            const start = readable(entry, wanted, maxBytes) ? dataStart(entry, await read(entry.localOffset, 30)) : undefined;
            const data = start === undefined ? undefined : inflated(entry, await read(start, entry.size), maxBytes);
            if (data) {
                found.set(entry.name, data);
            }
        }
    } catch {
        // unreadable or truncated: what was read so far
    } finally {
        await handle?.close().catch(() => undefined);
    }
    return found;
}
