vi.mock('vscode', () => ({}), { virtual: true });

import { describe, expect, it, vi } from "vitest";

import { parseJsonc, upsertArrayItem } from '../../../../../core/jsonc';
import { launchConfigurationKeys } from '../../../../../services/debug/launch/launchFiles';

const isStartup = (c: any) => c?.name === 'Startup';
const startupOf = (text: string) => (parseJsonc(text).value.configurations as any[]).find(isStartup);

describe('launchConfigurationKeys', () => {
    it('a switch from a Blazor WebAssembly entry to a coreclr one leaves none of its properties behind, and keeps the user\'s', () => {
        const blazor = {
            name: 'Startup', type: 'blazorwasm', request: 'launch', url: 'https://localhost:7001', projectPath: '${workspaceFolder}/Wasm/Wasm.csproj',
            hosted: false, browser: 'chrome', browserConfig: { runtimeExecutable: '/usr/bin/brave' }, dotNetConfig: { preLaunchTask: 'StartupPreBuild' },
            env: { ASPNETCORE_ENVIRONMENT: 'Development' }, justMyCode: false,
        };
        const text = JSON.stringify({ version: '0.2.0', configurations: [blazor] }, undefined, 4);
        const coreclr = { name: 'Startup', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/Api/bin/Debug/net10.0/Api.dll', cwd: '${workspaceFolder}/Api' };
        const after = startupOf(upsertArrayItem(text, 'configurations', isStartup, coreclr, 'first', launchConfigurationKeys('coreclr')));
        expect(after).toEqual({ ...coreclr, justMyCode: false });
    });

    it('a switch from an aspire entry to coreclr drops launchProfile and dashboardBrowser; a user env stays with coreclr', () => {
        const aspire = { name: 'Startup', type: 'aspire', request: 'launch', program: '${workspaceFolder}/AppHost/AppHost.csproj', launchProfile: 'https', dashboardBrowser: 'openExternalBrowser', env: { X: '1' } };
        const text = JSON.stringify({ version: '0.2.0', configurations: [aspire] }, undefined, 4);
        const coreclr = { name: 'Startup', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/AppHost/bin/Debug/net10.0/AppHost.dll', launchSettingsProfile: 'https' };
        const after = startupOf(upsertArrayItem(text, 'configurations', isStartup, coreclr, 'first', launchConfigurationKeys('coreclr')));
        expect(after).toEqual({ ...coreclr, env: { X: '1' } });
    });

    it('checkForDevCert is ours: a switch to a project without a browser removes it', () => {
        const web = { name: 'Startup', type: 'coreclr', request: 'launch', program: 'Web.dll', serverReadyAction: { action: 'openExternally' }, checkForDevCert: false, justMyCode: false };
        const text = JSON.stringify({ version: '0.2.0', configurations: [web] }, undefined, 4);
        const worker = { name: 'Startup', type: 'coreclr', request: 'launch', program: 'Worker.dll' };
        const after = startupOf(upsertArrayItem(text, 'configurations', isStartup, worker, 'first', launchConfigurationKeys('coreclr')));
        expect(after).toEqual({ ...worker, justMyCode: false });
    });
});
