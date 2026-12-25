// launch.json on Windows: the paths the extension writes below ${workspaceFolder} use forward slashes, as on Linux and macOS, so a
// launch.json in the repository reads the same on every system. cwd was once written with the system's separator
// ("${workspaceFolder}/src\\Shop.Web"), program with "/" (seen in the chain's Windows run, step 7.61).
vi.mock('path', async () => (await vi.importActual<typeof import('path')>('path')).win32);
vi.mock('vscode', () => ({}));

import { describe, expect, it, vi } from "vitest";

import { LaunchInputs, launchConfigurationFor } from '../../../../../services/debug/launch/launchConfiguration';

const workspacePath = 'C:\\work\\Contoso';
const inputs = (extra: Partial<LaunchInputs> = {}): LaunchInputs => ({
    projectPath: 'C:\\work\\Contoso\\src\\Shop.Web\\Shop.Web.csproj', workspacePath, name: 'Startup', preLaunchTask: 'StartupPreBuild', mode: 'debug',
    profile: { name: 'http', launchBrowser: false }, framework: 'net10.0', configuration: 'Debug', platform: 'Any CPU', isAppHost: false, aspireLauncher: false,
    targetPath: 'C:\\work\\Contoso\\src\\Shop.Web\\bin\\Debug\\net10.0\\Shop.Web.dll', os: 'win32', console: 'integratedTerminal', ...extra,
});

describe('launchConfigurationFor on Windows', () => {
    it('writes program and cwd below the workspace with forward slashes', () => {
        const { config } = launchConfigurationFor(inputs());
        expect(config.program).toBe('${workspaceFolder}/src/Shop.Web/bin/Debug/net10.0/Shop.Web.dll');
        expect(config.cwd).toBe('${workspaceFolder}/src/Shop.Web');
    });

    it('a Blazor WebAssembly app debugged in the browser gets the same cwd', () => {
        const { config } = launchConfigurationFor(inputs({ blazor: { kind: 'standalone', browser: { name: 'Edge', kind: 'edge', path: 'C:\\Edge\\msedge.exe' }, netcoredbg: false, hasProxy: true } }));
        expect(config.cwd).toBe('${workspaceFolder}/src/Shop.Web');
    });
});
