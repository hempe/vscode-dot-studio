import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const settings = { values: {} as Record<string, unknown>, updates: [] as unknown[][] };
jest.mock('vscode', () => ({
    workspace: {
        getConfiguration: () => ({
            inspect: () => settings.values,
            update: async (...args: unknown[]) => { settings.updates.push(args); },
        }),
    },
    extensions: { getExtension: () => undefined },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
}), { virtual: true });

import { blazorDebugConfiguration, ensureWasmDebuggingWithoutVsdbg, profileUrl, standaloneRunSettings } from '../../../../../services/debug/blazor/blazorLaunch';
import { LaunchProfile } from '../../../../../services/debug/launch/launchProfiles';

const profile = (fields: Partial<LaunchProfile> = {}): LaunchProfile => ({ name: 'http', launchBrowser: true, applicationUrl: 'http://localhost:5266', ...fields });
const brave = { name: 'Brave', kind: 'other' as const, path: '/usr/bin/brave' };

describe('profileUrl', () => {
    it('is the first applicationUrl, with a relative launchUrl after it, or an absolute launchUrl', () => {
        expect(profileUrl(profile({ applicationUrl: 'https://localhost:7020;http://localhost:5266' }))).toBe('https://localhost:7020');
        expect(profileUrl(profile({ launchUrl: 'counter' }))).toBe('http://localhost:5266/counter');
        expect(profileUrl(profile({ applicationUrl: 'http://localhost:5266/', launchUrl: '/counter' }))).toBe('http://localhost:5266/counter');
        expect(profileUrl(profile({ launchUrl: 'http://example.test/x' }))).toBe('http://example.test/x');
    });

    it('is undefined without a profile or URL', () => {
        expect(profileUrl(undefined)).toBeUndefined();
        expect(profileUrl(profile({ applicationUrl: undefined }))).toBeUndefined();
    });
});

describe('blazorDebugConfiguration', () => {
    let projectDir: string;
    beforeEach(() => {
        projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blazor-launch-'));
        fs.mkdirSync(path.join(projectDir, 'Properties'));
        fs.writeFileSync(path.join(projectDir, 'Properties', 'launchSettings.json'), JSON.stringify({
            profiles: {
                http: { commandName: 'Project', applicationUrl: 'http://localhost:5062', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
                args: { commandName: 'Project', applicationUrl: 'http://localhost:5063', commandLineArgs: '--seed 1' },
            },
        }));
    });
    afterEach(() => fs.rmSync(projectDir, { recursive: true, force: true }));

    const launch = { name: 'Startup', cwd: '${workspaceFolder}/App', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll', console: 'integratedTerminal' };

    it('a standalone app: dotnet run with the chosen profile, its URL, the browser by path', () => {
        const config = blazorDebugConfiguration({ ...launch, projectDir, kind: 'standalone', profile: profile({ name: 'other', applicationUrl: 'http://localhost:5299' }), preLaunchTask: 'StartupPreBuild' }, brave);
        expect(config).toEqual({
            name: 'Startup', type: 'blazorwasm', request: 'launch', cwd: '${workspaceFolder}/App', url: 'http://localhost:5299',
            browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, launchSettingsProfile: 'other',
            dotNetConfig: { args: ['run', '--launch-profile', 'other'], preLaunchTask: 'StartupPreBuild' },
        });
    });

    it('a hosted app (a Blazor Web App\'s server): its dll, the profile\'s URLs, environment and arguments, the build before', () => {
        const http = blazorDebugConfiguration({ ...launch, projectDir, kind: 'hosted', profile: profile({ applicationUrl: 'http://localhost:5062' }), preLaunchTask: 'StartupPreBuild' }, brave);
        expect(http).toMatchObject({
            type: 'blazorwasm', hosted: true, program: launch.program, url: 'http://localhost:5062', launchSettingsProfile: 'http',
            env: { ASPNETCORE_URLS: 'http://localhost:5062', ASPNETCORE_ENVIRONMENT: 'Development' },
            dotNetConfig: { console: 'integratedTerminal', preLaunchTask: 'StartupPreBuild' },
        });
        const withArgs = blazorDebugConfiguration({ ...launch, projectDir, kind: 'hosted', profile: profile({ name: 'args', applicationUrl: 'http://localhost:5063' }) }, brave);
        expect(withArgs.dotNetConfig).toEqual({ console: 'integratedTerminal', args: ['--seed', '1'] });
        expect(withArgs.env).toEqual({ ASPNETCORE_URLS: 'http://localhost:5063' });
    });

    it('Edge and Chrome are the C# extension\'s own browser values, without a path', () => {
        const edge = blazorDebugConfiguration({ ...launch, projectDir, kind: 'standalone', profile: undefined }, { name: 'Edge', kind: 'edge', path: 'x' });
        expect(edge).toMatchObject({ browser: 'edge' });
        expect(edge).not.toHaveProperty('browserConfig');
        expect(edge).not.toHaveProperty('url');
        expect(edge.dotNetConfig).toEqual({ args: ['run'] });
        expect(blazorDebugConfiguration({ ...launch, projectDir, kind: 'standalone', profile: undefined }, { name: 'Chrome', kind: 'chrome', path: 'x' }).browser).toBe('chrome');
    });
});

describe('standaloneRunSettings', () => {
    it('runs the development server, built before', () => {
        expect(standaloneRunSettings(profile())).toEqual({ program: 'dotnet', args: ['run', '--no-build', '--launch-profile', 'http'] });
        expect(standaloneRunSettings(undefined)).toEqual({ program: 'dotnet', args: ['run', '--no-build'] });
    });
});

describe('ensureWasmDebuggingWithoutVsdbg', () => {
    beforeEach(() => { settings.values = {}; settings.updates = []; });

    it('turns csharp.wasm.debug.useVSDbg off in the workspace when nobody has set it', async () => {
        await ensureWasmDebuggingWithoutVsdbg();
        expect(settings.updates).toEqual([['wasm.debug.useVSDbg', false, 2]]);
    });

    it('leaves a value someone set', async () => {
        settings.values = { globalValue: true };
        await ensureWasmDebuggingWithoutVsdbg();
        settings.values = { workspaceValue: false };
        await ensureWasmDebuggingWithoutVsdbg();
        expect(settings.updates).toEqual([]);
    });
});
