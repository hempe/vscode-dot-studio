import * as os from 'os';
import * as path from 'path';
import { RequestQueue } from '../../core/requestQueue';
import { folderReadme, localSourcePath } from './localFolderSource';
import { NuGetCredentialManager } from './nugetCredentialManager';
import { NuGetV3Service } from './nugetV3Service';
import { ASSET_PACKAGE_MAX, packageIcon, PackageAssetsDeps, packageReadme } from './packageAssets';
import { PackageBrowseService } from './packageBrowseService';

/** A few package downloads at a time for icons and READMEs (a list asks for each of its packages) */
const downloads = new RequestQueue(3, 'Package downloads for icons and READMEs');

/** Where the NuGet manager and Manage .NET Tools read a package's icon and README: the source it was found on only (#200) */
const deps: PackageAssetsDeps = {
    sources: () => PackageBrowseService.getPackageSources(),
    details: (packageId, source) => PackageBrowseService.getPackageDetails(packageId, source),
    download: (source, packageId, version) => downloads.next(async () =>
        NuGetV3Service.downloadPackage(source.url, packageId, version, await NuGetCredentialManager.getSourceToken(source), ASSET_PACKAGE_MAX), `${packageId} ${version}`),
    fetchFromSource: async (source, url, maxBytes) => NuGetV3Service.fetchBytes(url, await NuGetCredentialManager.getSourceToken(source), maxBytes),
    globalPackagesFolder: () => process.env.NUGET_PACKAGES || path.join(os.homedir(), '.nuget', 'packages'),
    folderReadme: (source, packageId, version) => folderReadme(localSourcePath(source.url) ?? source.url, packageId, version),
};

/** The icon of a package version from the source it was found on (`sourceName`: the one a search result names): an address, a `data:` URL or null */
export function sourcePackageIcon(packageId: string, version: string, sourceName?: string): Promise<string | null> {
    return packageIcon(packageId, version, sourceName, deps);
}

/** The README of a package version from the source it was found on: nuget.org's address, a `data:` URL of its text, or null */
export function sourcePackageReadme(packageId: string, version: string, sourceName?: string): Promise<string | null> {
    return packageReadme(packageId, version, sourceName, deps);
}
