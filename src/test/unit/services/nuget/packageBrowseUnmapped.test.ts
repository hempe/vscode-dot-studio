// #201: with a mapping no pattern matches the package, no source is asked (restore says NU1100; the manager's note says why)
vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }), { virtual: true });
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => true } }));
vi.mock('../../../../services/nuget/packageSourceMappingFiles', () => ({
    readSourceMapping: () => ({ 'nuget.org': ['Serilog*'], 'Company Feed': ['Company.*'] }),
}));

import { expect, it, vi } from "vitest";

import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';

const source = (name: string) => ({ name, url: `https://${name}/index.json`, enabled: true, isLocal: false });

it('asks no source for a package no pattern matches, and that is no failure', async () => {
    vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('nuget.org'), source('Company Feed')]);
    const lookup = vi.spyOn(NuGetV3Service, 'lookupPackageDetails');

    const result = await PackageBrowseService.lookupPackageDetails('Newtonsoft.Json');

    expect(lookup).not.toHaveBeenCalled();
    expect(result).toEqual({ package: null, failures: [] });
});
