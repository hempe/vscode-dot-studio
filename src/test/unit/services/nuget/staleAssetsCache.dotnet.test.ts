import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { refreshStaleAssetsCaches } from '../../../../services/nuget/staleAssetsCache';

/**
 * The NuGet manager's order with the real SDK (no network: a local feed, own HOME and package folder): the project file gets the
 * package, the C# server's design-time build reads the old assets file and writes its cache after our restore wrote the new one
 * (simulated: its cache is put back after the restore). The build then misses the package (CS0246) until the check touches the
 * assets file.
 */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 240000;

describe('a design-time build that writes its assets cache after our restore, with the real SDK', () => {
    let root: string;
    let env: NodeJS.ProcessEnv;
    const dotnet = (cwd: string, ...args: string[]) => spawnSync('dotnet', args, { cwd, env, encoding: 'utf8' });

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'stale-assets-sdk-')));
        const home = path.join(root, 'home');
        fs.mkdirSync(home);
        env = {
            ...process.env, HOME: home, USERPROFILE: home, DOTNET_CLI_HOME: home, NUGET_PACKAGES: path.join(root, 'packages'),
            DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', MSBUILDDISABLENODEREUSE: '1',
        };
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    withDotnet('the build fails with the stale cache and succeeds after the check touched the assets file', () => {
        const feed = path.join(root, 'feed');
        const framework = `net${dotnet(root, '--version').stdout.trim().split('.')[0]}.0`;
        fs.writeFileSync(path.join(root, 'nuget.config'),
            `<configuration><packageSources><clear /><add key="local" value="${feed}" /></packageSources></configuration>`);
        // The package: a library with one type
        const pkg = path.join(root, 'Pkg');
        fs.mkdirSync(pkg);
        fs.writeFileSync(path.join(pkg, 'Stale.Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${framework}</TargetFramework>`
            + '<PackageId>Stale.Pkg</PackageId><Version>1.0.0</Version></PropertyGroup></Project>');
        fs.writeFileSync(path.join(pkg, 'Thing.cs'), 'namespace Stale.Pkg; public class Thing { }\n');
        expect(dotnet(pkg, 'pack', '-o', feed, '-v', 'q').status).toBe(0);
        // The project, built once (its cache from assets without the package)
        const app = path.join(root, 'App');
        fs.mkdirSync(app);
        const csproj = path.join(app, 'App.csproj');
        fs.writeFileSync(csproj, `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${framework}</TargetFramework><Nullable>enable</Nullable></PropertyGroup></Project>`);
        expect(dotnet(app, 'build', '-v', 'q').status).toBe(0);

        // The NuGet manager writes the project file; the server's design-time build runs ResolvePackageAssets on it (old assets)
        fs.writeFileSync(csproj, fs.readFileSync(csproj, 'utf8').replace('</Project>', '<ItemGroup><PackageReference Include="Stale.Pkg" Version="1.0.0" /></ItemGroup></Project>'));
        fs.writeFileSync(path.join(app, 'Use.cs'), 'namespace App; public class Use { public Stale.Pkg.Thing? T; }\n');
        expect(dotnet(app, 'msbuild', '-t:ResolvePackageAssets', '-p:DesignTimeBuild=true', '-p:BuildingProject=false', '-p:SkipCompilerExecution=true',
            '-p:ProvideCommandLineArgs=true', '-v', 'q').status).toBe(0);
        const cachePath = path.join(app, 'obj', 'Debug', framework, 'App.assets.cache');
        const designTimeCache = fs.readFileSync(cachePath);
        // Our restore writes the new assets; the design-time build's write lands after it
        const restoreStarted = Date.now();
        expect(dotnet(app, 'restore', '-v', 'q').status).toBe(0);
        fs.writeFileSync(cachePath, designTimeCache);

        const stale = dotnet(app, 'build', '--no-restore', '-v', 'q');
        expect(stale.status).not.toBe(0);
        expect(stale.stdout).toContain('CS0246');

        expect(refreshStaleAssetsCaches([csproj], restoreStarted)).toEqual([path.join(app, 'obj', 'project.assets.json')]);
        const after = dotnet(app, 'build', '--no-restore', '-v', 'q');
        expect(after.stdout).not.toContain('CS0246');
        expect(after.status).toBe(0);
        // The cache the build wrote now is current: nothing more to touch
        expect(refreshStaleAssetsCaches([csproj], restoreStarted)).toEqual([]);
    }, TIMEOUT);
});
