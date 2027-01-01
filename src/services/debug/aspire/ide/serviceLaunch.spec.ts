import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { APPHOST_ENDPOINT_KEY, appHostOfLaunch, SERVICE_RUN_KEY, serviceDebugConfiguration, serviceDebugType } from './serviceLaunch';
import type { ServiceStart } from './protocol';

const APPHOST = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType></PropertyGroup>
  <ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" /></ItemGroup>
</Project>`;
const WEB = '<Project Sdk="Microsoft.NET.Sdk.Web"></Project>';

describe('serviceDebugConfiguration', () => {
    const start: ServiceStart = {
        projectPath: path.resolve('/repo/Shop.Api/Shop.Api.csproj'),
        debug: true,
        env: { ASPNETCORE_URLS: 'http://localhost:5123', OTEL_SERVICE_NAME: 'api' },
        args: ['--x'],
        cwd: path.resolve('/repo/Shop.Api'),
        buildConfiguration: 'Debug',
        suppressBuild: false,
    };

    it('launches the output under the service debug type, named after the project, with the run\'s environment, arguments and folder', () => {
        expect(serviceDebugConfiguration({ start, program: '/repo/Shop.Api/bin/Debug/net10.0/Shop.Api.dll', runId: 'run-1', endpointId: 'apphost-1' })).toEqual({
            name: 'Shop.Api',
            type: serviceDebugType(),
            request: 'launch',
            program: '/repo/Shop.Api/bin/Debug/net10.0/Shop.Api.dll',
            args: ['--x'],
            cwd: start.cwd,
            env: start.env,
            console: 'internalConsole',
            stopAtEntry: false,
            launchSettingsProfile: null,
            [SERVICE_RUN_KEY]: 'run-1',
            [APPHOST_ENDPOINT_KEY]: 'apphost-1',
        });
    });

    it('today the service debug type is coreclr, the one F5 uses', () => {
        expect(serviceDebugType()).toBe('coreclr');
    });

    it('a NoDebug run is a launch without debugging', () => {
        expect(serviceDebugConfiguration({ start: { ...start, debug: false }, program: 'x.dll', runId: 'r', endpointId: 'e' }).noDebug).toBe(true);
    });
});

describe('appHostOfLaunch', () => {
    let root: string;
    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'apphost-launch-'));
        fs.mkdirSync(path.join(root, 'Shop.AppHost', 'bin'), { recursive: true });
        fs.writeFileSync(path.join(root, 'Shop.AppHost', 'Shop.AppHost.csproj'), APPHOST);
        fs.mkdirSync(path.join(root, 'Shop.Web'));
        fs.writeFileSync(path.join(root, 'Shop.Web', 'Shop.Web.csproj'), WEB);
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    const launch = (over: Record<string, unknown> = {}) => ({
        type: 'coreclr', request: 'launch', program: path.join(root, 'Shop.AppHost/bin/Shop.AppHost.dll'), cwd: path.join(root, 'Shop.AppHost'),
        launchSettingsProfile: 'https', ...over,
    });

    it('finds the AppHost project in the launch\'s folder, with the launch profile', () => {
        expect(appHostOfLaunch(launch())).toEqual({ projectPath: path.join(root, 'Shop.AppHost', 'Shop.AppHost.csproj'), profile: 'https' });
    });

    it('is undefined for a project that is no AppHost', () => {
        expect(appHostOfLaunch(launch({ cwd: path.join(root, 'Shop.Web'), program: path.join(root, 'Shop.Web/bin/Shop.Web.dll') }))).toBeUndefined();
    });

    it('recognises a program next to Aspire.Hosting.dll (a launch.json written by hand, with another cwd)', () => {
        fs.writeFileSync(path.join(root, 'Shop.AppHost/bin/Aspire.Hosting.dll'), '');
        expect(appHostOfLaunch(launch({ cwd: root, launchSettingsProfile: undefined }))).toEqual({ profile: undefined });
    });

    it.each([
        ['Start Without Debugging (DCP runs the services itself, as Visual Studio\'s Ctrl+F5)', { noDebug: true }],
        ['an attach', { request: 'attach' }],
        ['one of our service launches', { [SERVICE_RUN_KEY]: 'run-1' }],
        ['a launch already prepared', { [APPHOST_ENDPOINT_KEY]: 'apphost-1' }],
    ])('is undefined for %s', (_, over) => {
        expect(appHostOfLaunch(launch(over))).toBeUndefined();
    });
});
