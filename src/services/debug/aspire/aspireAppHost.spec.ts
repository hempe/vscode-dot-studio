import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { appHostLauncher, aspireLaunchConfiguration, dashboardBrowserAction, findAspireCli, isAspireAppHost, needsAspireCli, suggestsAspireExtension } from './aspireAppHost';

// Aspire 17's AppHost (`dotnet new aspire-starter`, 17.0.2): a plain SDK project with the AppHost package
const APPHOST_17 = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" />
    <PackageReference Include="Aspire.Hosting.Dotnet" Version="17.0.2" />
  </ItemGroup>
</Project>`;
// Aspire 9: the AppHost SDK
const APPHOST_9 = `<Project Sdk="Microsoft.NET.Sdk">
  <Sdk Name="Aspire.AppHost.Sdk" Version="9.5.2" />
  <PropertyGroup><OutputType>Exe</OutputType><IsAspireHost>true</IsAspireHost></PropertyGroup>
  <ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="9.5.2" /></ItemGroup>
</Project>`;

describe('isAspireAppHost', () => {
    it.each([
        ['the Aspire.Hosting.AppHost package (Aspire 17)', APPHOST_17],
        ['the Aspire.AppHost.Sdk SDK (Aspire 9)', APPHOST_9],
        ['the SDK in the Project element', '<Project Sdk="Aspire.AppHost.Sdk/13.0.0"></Project>'],
        ['IsAspireHost', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><IsAspireHost>true</IsAspireHost></PropertyGroup></Project>'],
    ])('recognises an AppHost by %s', (_, xml) => {
        expect(isAspireAppHost(xml)).toBe(true);
    });

    it.each([
        ['a web project', '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>'],
        ['ServiceDefaults', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.Extensions.ServiceDiscovery" Version="10.0.0" /></ItemGroup></Project>'],
        ['an Aspire test project', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Aspire.Hosting.Testing" Version="17.0.2" /></ItemGroup></Project>'],
        ['a commented-out AppHost package', '<Project><!-- <PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" /> --></Project>'],
        ['IsAspireHost false', '<Project><PropertyGroup><IsAspireHost>false</IsAspireHost></PropertyGroup><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" /></ItemGroup></Project>'],
    ])('does not take %s for an AppHost', (_, xml) => {
        expect(isAspireAppHost(xml)).toBe(false);
    });
});

describe('needsAspireCli', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aspire-cli-')); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = (xml: string, sub = 'AppHost') => {
        fs.mkdirSync(path.join(dir, sub), { recursive: true });
        const file = path.join(dir, sub, `${sub}.csproj`);
        fs.writeFileSync(file, xml);
        return file;
    };

    it('an Aspire 17 AppHost builds only with the Aspire CLI (ASPIRE009)', () => {
        expect(needsAspireCli(project(APPHOST_17))).toBe(true);
    });

    it('an Aspire 9 or 13 AppHost does not (the CLI bundle came with 17)', () => {
        expect(needsAspireCli(project(APPHOST_9))).toBe(false);
        expect(needsAspireCli(project('<Project Sdk="Aspire.AppHost.Sdk/13.6.5"></Project>'))).toBe(false);
        expect(needsAspireCli(project(APPHOST_17.replace(/17\.0\.2/g, '13.6.5')))).toBe(false);
    });

    it('reads the version from Directory.Packages.props (central package management)', () => {
        const file = project(APPHOST_17.replace(/ Version="17\.0\.2"/g, ''));
        fs.writeFileSync(path.join(dir, 'Directory.Packages.props'), '<Project><ItemGroup><PackageVersion Include="Aspire.Hosting.AppHost" Version="13.1.0" /></ItemGroup></Project>');
        expect(needsAspireCli(file)).toBe(false);
        fs.writeFileSync(path.join(dir, 'Directory.Packages.props'), '<Project><ItemGroup><PackageVersion Include="Aspire.Hosting.AppHost" Version="17.1.0" /></ItemGroup></Project>');
        expect(needsAspireCli(file)).toBe(true);
    });

    it('an AppHost of unknown version counts as a current one', () => {
        expect(needsAspireCli(project(APPHOST_17.replace(/ Version="17\.0\.2"/g, '')))).toBe(true);
    });

    it('not when the project names the CLI or its bundle itself (AspireCliPath, AspireCliBundlePath)', () => {
        expect(needsAspireCli(project(APPHOST_17.replace('</Project>', '<PropertyGroup><AspireCliPath>/opt/aspire</AspireCliPath></PropertyGroup></Project>')))).toBe(false);
    });

    it('not for a project that is no AppHost, nor for one that cannot be read', () => {
        expect(needsAspireCli(project('<Project Sdk="Microsoft.NET.Sdk.Web"></Project>'))).toBe(false);
        expect(needsAspireCli(path.join(dir, 'Missing', 'Missing.csproj'))).toBe(false);
    });
});

describe('findAspireCli', () => {
    it('finds aspire on PATH', () => {
        const exists = (file: string) => file === path.join('/opt/aspire/bin', 'aspire');
        expect(findAspireCli({ PATH: ['/usr/bin', '/opt/aspire/bin'].join(path.delimiter) }, 'linux', exists)).toBe(path.join('/opt/aspire/bin', 'aspire'));
        expect(findAspireCli({ PATH: '/usr/bin' }, 'linux', exists)).toBeUndefined();
    });

    it('on Windows with the extensions of PATHEXT, and Path spelled any way', () => {
        const exists = (file: string) => file.toLowerCase() === path.join('C:\\tools', 'aspire.exe').toLowerCase();
        expect(findAspireCli({ Path: 'C:\\tools', PATHEXT: '.COM;.EXE;.CMD' }, 'win32', exists)).toBeDefined();
    });

    it('AspireCliPath or AspireCliBundlePath in the environment count as found (MSBuild reads them)', () => {
        expect(findAspireCli({ PATH: '', AspireCliPath: '/x/aspire' }, 'linux', () => false)).toBe('/x/aspire');
        expect(findAspireCli({ PATH: '', AspireCliBundlePath: '/x/bundle' }, 'linux', () => false)).toBe('/x/bundle');
    });
});

describe('appHostLauncher and the Aspire extension hint', () => {
    it("uses Microsoft's Aspire extension when it and Microsoft's C# extension are installed", () => {
        expect(appHostLauncher({ microsoftCSharp: true, aspireExtension: true })).toBe('aspire');
    });

    it('keeps coreclr otherwise (the Aspire extension debugs nothing without ms-dotnettools.csharp)', () => {
        expect(appHostLauncher({ microsoftCSharp: true, aspireExtension: false })).toBe('coreclr');
        expect(appHostLauncher({ microsoftCSharp: false, aspireExtension: true })).toBe('coreclr');
        expect(appHostLauncher({ microsoftCSharp: false, aspireExtension: false })).toBe('coreclr');
    });

    it("suggests the Aspire extension only with Microsoft's C# extension and until Don't Ask Again", () => {
        expect(suggestsAspireExtension({ microsoftCSharp: true, aspireExtension: false }, false)).toBe(true);
        expect(suggestsAspireExtension({ microsoftCSharp: true, aspireExtension: false }, true)).toBe(false);
        expect(suggestsAspireExtension({ microsoftCSharp: true, aspireExtension: true }, false)).toBe(false);
        expect(suggestsAspireExtension({ microsoftCSharp: false, aspireExtension: false }, false)).toBe(false);
    });
});

describe('the dashboard link', () => {
    it('opens the login URL with its token, not the first "Now listening on" (the dashboard without the token)', () => {
        const action = dashboardBrowserAction();
        expect(action).toEqual({ action: 'openExternally', pattern: '\\bLogin to the dashboard at\\s+(https?://\\S+)', uriFormat: '%s' });
        const line = 'info: Aspire.Hosting.DistributedApplication[0]\n      Login to the dashboard at https://localhost:17245/login?t=0e58bf70a1';
        expect(new RegExp(action.pattern).exec(line)?.[1]).toBe('https://localhost:17245/login?t=0e58bf70a1');
        expect(new RegExp(action.pattern).test('Now listening on: https://localhost:17245')).toBe(false);
    });
});

describe('aspireLaunchConfiguration', () => {
    it("is the Aspire extension's launch configuration with the project file, the profile and the dashboard opened when the profile opens a browser", () => {
        expect(aspireLaunchConfiguration({
            name: 'Startup', program: '${workspaceFolder}/Shop.AppHost/Shop.AppHost.csproj',
            profile: { name: 'https', launchBrowser: true }, preLaunchTask: 'StartupPreBuild',
        })).toEqual({
            name: 'Startup', type: 'aspire', request: 'launch', program: '${workspaceFolder}/Shop.AppHost/Shop.AppHost.csproj',
            launchProfile: 'https', dashboardBrowser: 'openExternalBrowser', preLaunchTask: 'StartupPreBuild',
        });
    });

    it("without a browser in the profile the Aspire extension's own setting (aspire.dashboardBrowser) decides; without a profile neither", () => {
        expect(aspireLaunchConfiguration({ name: 'X', program: 'p', profile: { name: 'http', launchBrowser: false } }))
            .toEqual({ name: 'X', type: 'aspire', request: 'launch', program: 'p', launchProfile: 'http' });
        expect(aspireLaunchConfiguration({ name: 'X', program: 'p', profile: undefined }))
            .toEqual({ name: 'X', type: 'aspire', request: 'launch', program: 'p' });
    });
});
