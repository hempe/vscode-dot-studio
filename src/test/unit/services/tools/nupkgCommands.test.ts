import * as zlib from 'zlib';
import { toolCommandsFromNupkg } from '../../../../services/tools/nupkgCommands';

/** A zip as NuGet writes one: local headers, the central directory, the end record */
function zip(files: { name: string; text: string; store?: boolean }[]): Buffer {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const raw = Buffer.from(file.text);
        const data = file.store ? raw : zlib.deflateRawSync(raw);
        const name = Buffer.from(file.name);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(file.store ? 0 : 8, 8);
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

const settings = '<DotNetCliTool Version="1"><Commands><Command Name="dotnet-ef" EntryPoint="dotnet-ef.dll" Runner="dotnet" /></Commands></DotNetCliTool>';

describe('the commands of a tool package', () => {
    it('reads them from tools/<framework>/any/DotnetToolSettings.xml (deflated)', () => {
        const nupkg = zip([
            { name: 'dotnet-ef.nuspec', text: '<package/>' },
            { name: 'tools/net8.0/any/dotnet-ef.dll', text: 'MZ' },
            { name: 'tools/net8.0/any/DotnetToolSettings.xml', text: settings },
        ]);
        expect(toolCommandsFromNupkg(nupkg)).toEqual(['dotnet-ef']);
    });

    it('reads a stored entry too', () => {
        expect(toolCommandsFromNupkg(zip([{ name: 'tools/net10.0/any/DotnetToolSettings.xml', text: settings, store: true }]))).toEqual(['dotnet-ef']);
    });

    it('has none for a package that is not a tool, or for bytes that are not a zip', () => {
        expect(toolCommandsFromNupkg(zip([{ name: 'lib/net8.0/A.dll', text: 'MZ' }]))).toEqual([]);
        expect(toolCommandsFromNupkg(Buffer.from('not a zip at all'))).toEqual([]);
    });

    it('does not unzip a settings file bigger than any real one (a zip bomb in a package from a feed)', () => {
        const settings = '<DotNetCliTool Version="1"><Commands><Command Name="bomb" EntryPoint="a.dll" Runner="dotnet" /></Commands></DotNetCliTool>';
        const nupkg = zip([{ name: 'tools/net8.0/any/DotnetToolSettings.xml', text: settings + ' '.repeat(2 * 1024 * 1024) }]);
        expect(toolCommandsFromNupkg(nupkg)).toEqual([]);
    });
});
