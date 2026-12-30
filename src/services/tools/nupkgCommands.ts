import { readZipEntries } from '../nuget/nupkgZip';
import { parseToolSettingsCommands } from './dotnetTools';

/** A real DotnetToolSettings.xml has a few hundred bytes: a settings file that unzips to more is no real one (a zip bomb from a feed) */
const MAX_SETTINGS_BYTES = 1024 * 1024;
const SETTINGS = /^tools\/[^/]+\/[^/]+\/DotnetToolSettings\.xml$/i;

/**
 * The commands a tool package provides, from the `DotnetToolSettings.xml` in the package (a zip): what the details of a tool
 * that is not installed show (`dotnet tool list` knows them only after the install). Empty when the bytes are no tool package.
 */
export function toolCommandsFromNupkg(nupkg: Buffer): string[] {
    try {
        const [settings] = readZipEntries(nupkg, name => SETTINGS.test(name), MAX_SETTINGS_BYTES).values();
        return settings ? parseToolSettingsCommands(settings.toString('utf8')) : [];
    } catch {
        return [];
    }
}
