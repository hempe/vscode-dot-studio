vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }), { virtual: true });

import { afterEach, describe, expect, it, vi } from "vitest";

import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { NuGetCredentialManager } from '../../../../services/nuget/nugetCredentialManager';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isNuGetOrgUrl } from '../../../../types/nuget';

const source = (name: string, url: string, enabled = true) => ({ name, url, enabled, isLocal: false });

describe('icons and READMEs come from nuget.org only for nuget.org\'s packages (review A4-17, #200)', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('recognizes nuget.org URLs, not look-alikes', () => {
        expect(isNuGetOrgUrl('https://api.nuget.org/v3/index.json')).toBe(true);
        expect(isNuGetOrgUrl('https://www.nuget.org/api/v2')).toBe(true);
        expect(isNuGetOrgUrl('https://nuget.org.evil.example/v3/index.json')).toBe(false);
        expect(isNuGetOrgUrl('https://pkgs.dev.azure.com/org/_packaging/feed/nuget/v3/index.json')).toBe(false);
        expect(isNuGetOrgUrl('/srv/packages')).toBe(false);
    });

    it('a package of a private-only configuration, or with nuget.org disabled, gets no nuget.org address', async () => {
        const sources = vi.spyOn(PackageBrowseService, 'getPackageSources');
        vi.spyOn(PackageBrowseService, 'getPackageDetails').mockResolvedValue({ id: 'Company.Core', currentVersion: '1.0.0', sourceNames: ['private'] });
        const download = vi.spyOn(NuGetV3Service, 'downloadPackage').mockResolvedValue(undefined);
        // Neither the user's credentials nor their package folder are read
        vi.spyOn(NuGetCredentialManager, 'getSourceToken').mockResolvedValue(undefined);
        const saved = process.env.NUGET_PACKAGES;
        process.env.NUGET_PACKAGES = fs.mkdtempSync(path.join(os.tmpdir(), 'no-packages-'));
        sources.mockResolvedValue([source('private', 'https://pkgs.dev.azure.com/o/_packaging/f/nuget/v3/index.json')]);
        expect(await NuGetManagerService.packageIcon('Company.Core', '1.0.0')).toBeNull();
        sources.mockResolvedValue([source('private', 'https://p/index.json'), source('nuget.org', 'https://api.nuget.org/v3/index.json', false)]);
        expect(await NuGetManagerService.packageReadme('Company.Core', '1.0.0')).toBeNull();
        expect(download.mock.calls.every(call => !/nuget\.org/.test(call[0]))).toBe(true);
        fs.rmSync(process.env.NUGET_PACKAGES, { recursive: true, force: true });
        if (saved === undefined) delete process.env.NUGET_PACKAGES; else process.env.NUGET_PACKAGES = saved;
    });

    it('a nuget.org package gets nuget.org\'s addresses when nuget.org is a source', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([source('private', 'https://p/index.json'), source('nuget.org', 'https://api.nuget.org/v3/index.json')]);
        vi.spyOn(PackageBrowseService, 'getPackageDetails').mockResolvedValue({ id: 'Serilog', currentVersion: '4.0.0', sourceNames: ['nuget.org'] });
        expect(await NuGetManagerService.packageIcon('Serilog', '4.0.0')).toBe('https://api.nuget.org/v3-flatcontainer/serilog/4.0.0/icon');
    });
});
