import * as zlib from 'zlib';
import { parseToolSettingsCommands } from './dotnetTools';

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
/** A real DotnetToolSettings.xml has a few hundred bytes */
const MAX_SETTINGS_BYTES = 1024 * 1024;
const SETTINGS = /^tools\/[^/]+\/[^/]+\/DotnetToolSettings\.xml$/i;

/**
 * The commands a tool package provides, from the `DotnetToolSettings.xml` in the package (a zip): what the details of a tool
 * that is not installed show (`dotnet tool list` knows them only after the install). Empty when the bytes are no tool package.
 */
export function toolCommandsFromNupkg(nupkg: Buffer): string[] {
    try {
        // The end record is the last 22 bytes, unless the zip has a comment after it
        let end = -1;
        for (let at = nupkg.length - 22; at >= Math.max(0, nupkg.length - 22 - 0xffff); at--) {
            if (nupkg.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) {
                end = at;
                break;
            }
        }
        if (end < 0) {
            return [];
        }
        const count = nupkg.readUInt16LE(end + 10);
        let at = nupkg.readUInt32LE(end + 16);
        for (let i = 0; i < count && nupkg.readUInt32LE(at) === CENTRAL_ENTRY; i++) {
            const method = nupkg.readUInt16LE(at + 10);
            const size = nupkg.readUInt32LE(at + 20);
            const nameLength = nupkg.readUInt16LE(at + 28);
            const extraLength = nupkg.readUInt16LE(at + 30);
            const commentLength = nupkg.readUInt16LE(at + 32);
            const localOffset = nupkg.readUInt32LE(at + 42);
            const name = nupkg.toString('utf8', at + 46, at + 46 + nameLength);
            if (SETTINGS.test(name) && nupkg.readUInt32LE(localOffset) === LOCAL_HEADER) {
                const start = localOffset + 30 + nupkg.readUInt16LE(localOffset + 26) + nupkg.readUInt16LE(localOffset + 28);
                const data = nupkg.subarray(start, start + size);
                if (method !== 8 && data.length > MAX_SETTINGS_BYTES) {
                    return [];
                }
                // A package from a feed: a settings file that unzips to more is no real one (a zip bomb fails here)
                const xml = (method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_SETTINGS_BYTES }) : data).toString('utf8');
                return parseToolSettingsCommands(xml);
            }
            at += 46 + nameLength + extraLength + commentLength;
        }
        return [];
    } catch {
        return [];
    }
}
