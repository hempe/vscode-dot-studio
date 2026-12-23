import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { crc32, zipFolder } from '../../../../../services/build/publish/zipFolder';

/** Reads a zip through its central directory, as Kudu's unzip does: name, method, CRC and the inflated content */
function readZip(zip: Buffer): { name: string; method: number; crc: number; data: Buffer }[] {
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    expect(end).toBeGreaterThanOrEqual(0);
    const count = zip.readUInt16LE(end + 10);
    let offset = zip.readUInt32LE(end + 16);
    const entries = [];
    for (let i = 0; i < count; i++) {
        expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
        const method = zip.readUInt16LE(offset + 10);
        const crc = zip.readUInt32LE(offset + 16);
        const compressed = zip.readUInt32LE(offset + 20);
        const nameLength = zip.readUInt16LE(offset + 28);
        const extra = zip.readUInt16LE(offset + 30);
        const comment = zip.readUInt16LE(offset + 32);
        const local = zip.readUInt32LE(offset + 42);
        const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
        expect(zip.readUInt32LE(local)).toBe(0x04034b50);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const raw = zip.subarray(start, start + compressed);
        entries.push({ name, method, crc, data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw) });
        offset += 46 + nameLength + extra + comment;
    }
    return entries;
}

describe('zipFolder', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-folder-')); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('computes CRC-32 as zip does', () => {
        expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
        expect(crc32(Buffer.alloc(0))).toBe(0);
    });

    it('zips the folder\'s content (not the folder itself) with forward slashes, deflated, CRCs right', async () => {
        fs.writeFileSync(path.join(dir, 'Shop.Web.dll'), Buffer.alloc(5000, 7));
        fs.mkdirSync(path.join(dir, 'wwwroot', 'css'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'wwwroot', 'css', 'site.css'), 'body { color: red; }');
        fs.writeFileSync(path.join(dir, 'empty.txt'), '');
        fs.writeFileSync(path.join(dir, 'Ünïcode.json'), '{}');
        const entries = readZip(await zipFolder(dir));
        expect(entries.map(entry => entry.name).sort()).toEqual(['Shop.Web.dll', 'empty.txt', 'wwwroot/css/site.css', 'Ünïcode.json'].sort());
        const dll = entries.find(entry => entry.name === 'Shop.Web.dll')!;
        expect(dll.method).toBe(8);
        expect(dll.data.equals(Buffer.alloc(5000, 7))).toBe(true);
        for (const entry of entries) {
            expect(entry.crc).toBe(crc32(entry.data));
        }
        expect(entries.find(entry => entry.name === 'wwwroot/css/site.css')!.data.toString()).toBe('body { color: red; }');
    });

    it('zips an empty folder into an empty archive', async () => {
        expect(readZip(await zipFolder(dir))).toEqual([]);
    });
});
