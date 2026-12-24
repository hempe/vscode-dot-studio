import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readZipEntries, readZipFileEntries } from '../../../../services/nuget/nupkgZip';
import { zip } from './nupkgFixture';

describe('reading entries of a .nupkg (a zip)', () => {
    const files = [
        { name: 'Foo.nuspec', data: '<package><metadata><id>Foo</id></metadata></package>' },
        { name: 'icon.png', data: Buffer.from([1, 2, 3, 250]), store: true },
        { name: 'lib/net8.0/Foo.dll', data: 'MZ'.repeat(1000) },
    ];

    it('reads the wanted entries of a buffer, deflated and stored', () => {
        const entries = readZipEntries(zip(files), name => name.endsWith('.nuspec') || name === 'icon.png');
        expect([...entries.keys()]).toEqual(['Foo.nuspec', 'icon.png']);
        expect(entries.get('Foo.nuspec')!.toString()).toContain('<id>Foo</id>');
        expect([...entries.get('icon.png')!]).toEqual([1, 2, 3, 250]);
    });

    it('reads them from a file without reading the rest', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nupkg-zip-'));
        const file = path.join(dir, 'foo.1.0.0.nupkg');
        fs.writeFileSync(file, zip(files));
        const entries = await readZipFileEntries(file, name => name.endsWith('.nuspec'));
        expect([...entries.keys()]).toEqual(['Foo.nuspec']);
        expect(entries.get('Foo.nuspec')!.toString()).toContain('<id>Foo</id>');
        fs.rmSync(dir, { recursive: true, force: true });
    });

    it('skips an entry larger than the limit', async () => {
        const entries = readZipEntries(zip(files), name => name.endsWith('.dll'), 100);
        expect(entries.size).toBe(0);
    });

    it('gives nothing for bytes that are no zip', async () => {
        expect(readZipEntries(Buffer.from('not a zip at all, just text'), () => true).size).toBe(0);
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nupkg-zip-'));
        const file = path.join(dir, 'broken.nupkg');
        fs.writeFileSync(file, 'nope');
        expect((await readZipFileEntries(file, () => true)).size).toBe(0);
        fs.rmSync(dir, { recursive: true, force: true });
    });
});
