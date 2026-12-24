import { readZipEntries } from '../nuget/nupkgZip';
import { parseToolSettingsCommands } from './dotnetTools';

const SETTINGS = /^tools\/[^/]+\/[^/]+\/DotnetToolSettings\.xml$/i;

/**
 * The commands a tool package provides, from the `DotnetToolSettings.xml` in the package (a zip): what the details of a tool
 * that is not installed show (`dotnet tool list` knows them only after the install). Empty when the bytes are no tool package.
 */
export function toolCommandsFromNupkg(nupkg: Buffer): string[] {
    try {
        const [settings] = readZipEntries(nupkg, name => SETTINGS.test(name)).values();
        return settings ? parseToolSettingsCommands(settings.toString('utf8')) : [];
    } catch {
        return [];
    }
}
