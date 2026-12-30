import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { appHostLauncher, aspireAppHostVersion, aspireLaunchConfiguration, dashboardBrowserAction, findAspireCli, globalAspireCli, globalToolsDir, isAspireAppHost, needsAspireCli, pathWith, suggestsAspireExtension } from './aspireAppHost';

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
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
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
        // A simulated Linux on any host: its ':' and '/' (the host's path.delimiter and path.join broke this on Windows)
        const exists = (file: string) => file === '/opt/aspire/bin/aspire';
        expect(findAspireCli({ PATH: '/usr/bin:/opt/aspire/bin' }, 'linux', exists)).toBe('/opt/aspire/bin/aspire');
        expect(findAspireCli({ PATH: '/usr/bin' }, 'linux', exists)).toBeUndefined();
    });

    it('on Windows with the extensions of PATHEXT, and Path spelled any way', () => {
        const exists = (file: string) => file.toLowerCase() === 'c:\\tools\\aspire.exe';
        expect(findAspireCli({ Path: 'C:\\tools', PATHEXT: '.COM;.EXE;.CMD' }, 'win32', exists)).toBe('C:\\tools\\aspire.exe');
    });

    it('AspireCliPath or AspireCliBundlePath in the environment count as found (MSBuild reads them)', () => {
        expect(findAspireCli({ PATH: '', AspireCliPath: '/x/aspire' }, 'linux', () => false)).toBe('/x/aspire');
        expect(findAspireCli({ PATH: '', AspireCliBundlePath: '/x/bundle' }, 'linux', () => false)).toBe('/x/bundle');
    });
});

describe('the Aspire CLI as a global .NET tool', () => {
    it('global tools live in .dotnet/tools of DOTNET_CLI_HOME, else of the home folder', () => {
        expect(globalToolsDir({ DOTNET_CLI_HOME: '/cli' }, '/home/me')).toBe(path.join('/cli', '.dotnet', 'tools'));
        expect(globalToolsDir({}, '/home/me')).toBe(path.join('/home/me', '.dotnet', 'tools'));
    });

    it('finds aspire (aspire.exe on Windows) there', () => {
        const tools = path.join('/home/me', '.dotnet', 'tools');
        expect(globalAspireCli({}, 'linux', '/home/me', file => file === path.join(tools, 'aspire'))).toBe(path.join(tools, 'aspire'));
        expect(globalAspireCli({}, 'win32', '/home/me', file => file === path.join(tools, 'aspire.exe'))).toBe(path.join(tools, 'aspire.exe'));
        expect(globalAspireCli({}, 'linux', '/home/me', () => false)).toBeUndefined();
    });

    it('on Windows also the aspire.cmd shim dotnet tool install -g writes for Aspire.Cli (CI run 50670671674: .dotnet\\tools held only aspire.cmd)', () => {
        const tools = path.join('C:\\Users\\me', '.dotnet', 'tools');
        expect(globalAspireCli({}, 'win32', 'C:\\Users\\me', file => file === path.join(tools, 'aspire.cmd'))).toBe(path.join(tools, 'aspire.cmd'));
        expect(globalAspireCli({ PATHEXT: '.COM;.EXE;.BAT;.CMD' }, 'win32', 'C:\\Users\\me', file => file === path.join(tools, 'aspire.cmd'))).toBe(path.join(tools, 'aspire.cmd'));
        expect(globalAspireCli({}, 'linux', '/home/me', file => file === path.join('/home/me', '.dotnet', 'tools', 'aspire.cmd'))).toBeUndefined();
    });

    it('pathWith puts a folder first on PATH unless it is there (any case on Windows)', () => {
        expect(pathWith('/a:/b', '/t', 'linux')).toBe('/t:/a:/b');
        expect(pathWith('/a:/t', '/t', 'linux')).toBeUndefined();
        expect(pathWith('C:\\a;C:\\Users\\me\\.dotnet\\tools', 'c:\\users\\me\\.dotnet\\tools', 'win32')).toBeUndefined();
        expect(pathWith('', '/t', 'linux')).toBe('/t');
    });
});

describe('aspireAppHostVersion', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apphost-version-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
    const write = (xml: string, props?: string) => {
        const file = path.join(dir, 'App.AppHost', 'App.AppHost.csproj');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, xml);
        if (props) {
            fs.writeFileSync(path.join(dir, 'Directory.Packages.props'), props);
        }
        return file;
    };

    it("the AppHost package's exact version (the CLI version paired with it)", () => {
        expect(aspireAppHostVersion(write('<Project><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" /></ItemGroup></Project>'))).toBe('17.0.2');
    });

    it('from Directory.Packages.props with Central Package Management', () => {
        expect(aspireAppHostVersion(write('<Project><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" /></ItemGroup></Project>',
            '<Project><ItemGroup><PackageVersion Include="Aspire.Hosting.AppHost" Version="17.1.0-preview.1" /></ItemGroup></Project>'))).toBe('17.1.0-preview.1');
    });

    it('none for a range, a property or no package', () => {
        expect(aspireAppHostVersion(write('<Project><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="[17.0.0, )" /></ItemGroup></Project>'))).toBeUndefined();
        expect(aspireAppHostVersion(write('<Project><ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="$(AspireVersion)" /></ItemGroup></Project>'))).toBeUndefined();
        expect(aspireAppHostVersion(write('<Project Sdk="Microsoft.NET.Sdk.Web"></Project>'))).toBeUndefined();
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
