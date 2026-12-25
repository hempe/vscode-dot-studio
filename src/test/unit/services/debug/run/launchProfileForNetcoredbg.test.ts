import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// Which C# extensions are installed: the Open VSX one (netcoredbg) and/or Microsoft's; the editor (vscode: Microsoft's VS Code)
const installed = new Set<string>();
const editor = { uriScheme: 'vscode' };
vi.mock('vscode', () => ({
    EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
    extensions: { getExtension: (id: string) => (installed.has(id) ? { id } : undefined) },
    env: { get uriScheme() { return editor.uriScheme; } },
}), { virtual: true });

import { RunWithoutDebuggerProvider, RUN_DEBUG_TYPE } from '../../../../../services/debug/run/runWithoutDebugger';

/**
 * F5 with the Open VSX C# extension: its debugger (netcoredbg) ignores `launchSettingsProfile` (muhammad-sammy.csharp 11.10.5 has no code
 * for it), so a web app started on port 5000 in Production. The launch gets the profile's URLs, environment and arguments itself.
 */
describe('a coreclr launch with a launch profile', () => {
    let dir: string;
    const provider = new RunWithoutDebuggerProvider();
    const resolve = (config: Record<string, unknown>) => provider.resolveDebugConfigurationWithSubstitutedVariables(undefined, {
        name: 'Startup', type: 'coreclr', request: 'launch', program: path.join(dir, 'bin', 'Web.dll'), cwd: dir, ...config,
    });

    beforeEach(() => {
        installed.clear();
        editor.uriScheme = 'vscode';
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-profile-'));
        fs.mkdirSync(path.join(dir, 'Properties'));
        fs.writeFileSync(path.join(dir, 'Properties', 'launchSettings.json'), JSON.stringify({ profiles: {
            http: { commandName: 'Project', applicationUrl: 'http://localhost:5184', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development', FEATURE: 'on' } },
            seeded: { commandName: 'Project', commandLineArgs: '--seed "two words"', applicationUrl: 'https://localhost:7001;http://localhost:5001' },
        } }));
    });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    describe('with the Open VSX C# extension only (netcoredbg)', () => {
        beforeEach(() => { installed.add('muhammad-sammy.csharp'); });

        it('gets the profile\'s applicationUrl as ASPNETCORE_URLS and its environment variables', () => {
            const config = resolve({ launchSettingsProfile: 'http' });
            expect(config?.type).toBe('coreclr');
            expect(config?.env).toEqual({ ASPNETCORE_URLS: 'http://localhost:5184', ASPNETCORE_ENVIRONMENT: 'Development', FEATURE: 'on' });
        });

        it('gets the profile\'s commandLineArgs when the configuration has none', () => {
            expect(resolve({ launchSettingsProfile: 'seeded' })?.args).toEqual(['--seed', 'two words']);
            expect(resolve({ launchSettingsProfile: 'seeded', args: ['own'] })?.args).toEqual(['own']);
        });

        it('keeps the configuration\'s own env over the profile\'s', () => {
            expect(resolve({ launchSettingsProfile: 'http', env: { ASPNETCORE_ENVIRONMENT: 'Staging' } })?.env)
                .toMatchObject({ ASPNETCORE_URLS: 'http://localhost:5184', ASPNETCORE_ENVIRONMENT: 'Staging', FEATURE: 'on' });
        });

        it('leaves a configuration without a profile, or with one that is not there, as it is', () => {
            expect(resolve({ args: [] })).toEqual(expect.not.objectContaining({ env: expect.anything() }));
            expect(resolve({ launchSettingsProfile: 'gone' })).toEqual(expect.not.objectContaining({ env: expect.anything() }));
        });

        it('a run without debugging still becomes the run without a debugger (which applies the profile itself)', () => {
            expect(resolve({ launchSettingsProfile: 'http', noDebug: true })?.type).toBe(RUN_DEBUG_TYPE);
        });
    });

    it('with Microsoft\'s C# extension the configuration stays as it is: its debugger applies launchSettingsProfile', () => {
        installed.add('ms-dotnettools.csharp');
        const config = resolve({ launchSettingsProfile: 'http' });
        expect(config?.env).toBeUndefined();
        expect(config?.launchSettingsProfile).toBe('http');
    });

    // probe/both-csharp-extensions: only one C# extension runs; this extension starts the one for the editor
    it('with both C# extensions in Microsoft\'s VS Code: Microsoft\'s is the one in use, the configuration stays as it is', () => {
        installed.add('ms-dotnettools.csharp');
        installed.add('muhammad-sammy.csharp');
        expect(resolve({ launchSettingsProfile: 'http' })?.env).toBeUndefined();
        expect(resolve({ launchSettingsProfile: 'http', noDebug: true })?.type).toBe('coreclr');
    });

    it('with both C# extensions in another editor (VSCodium, Code - OSS): the Open VSX one is in use, netcoredbg gets the profile and Ctrl+F5 the run without a debugger', () => {
        installed.add('ms-dotnettools.csharp');
        installed.add('muhammad-sammy.csharp');
        editor.uriScheme = 'vscodium';
        expect(resolve({ launchSettingsProfile: 'http' })?.env).toMatchObject({ ASPNETCORE_URLS: 'http://localhost:5184' });
        expect(resolve({ launchSettingsProfile: 'http', noDebug: true })?.type).toBe(RUN_DEBUG_TYPE);
    });
});
