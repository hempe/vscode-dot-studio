// F5 with DotRush as the C# backend (issue #27): its debugger (clrdbg) applies `launchSettingsProfile` from the file in
// `launchSettingsFilePath`; when that is missing, DotRush's extension fills in the launchSettings.json of ITS startup project (its own
// status bar choice), not of the project the configuration starts. The launch names the file of its own project (cwd) instead.
const installed = new Set<string>();
jest.mock('vscode', () => ({
    EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
    extensions: { getExtension: (id: string) => (installed.has(id) ? { id } : undefined) },
}), { virtual: true });

import { RunWithoutDebuggerProvider } from '../../../../../services/debug/run/runWithoutDebugger';

describe('a coreclr launch with a launch profile under DotRush', () => {
    const provider = new RunWithoutDebuggerProvider();
    const resolve = (config: Record<string, unknown>) => provider.resolveDebugConfiguration(undefined, {
        name: 'Startup', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/src/Web/bin/Debug/net10.0/Web.dll', cwd: '${workspaceFolder}/src/Web', ...config,
    });

    beforeEach(() => installed.clear());

    it('names the launchSettings.json of its project (cwd)', () => {
        installed.add('nromanov.dotrush');
        expect(resolve({ launchSettingsProfile: 'http' })?.launchSettingsFilePath).toBe('${workspaceFolder}/src/Web/Properties/launchSettings.json');
    });

    it('keeps a launchSettingsFilePath of its own, and adds none without a profile or a cwd', () => {
        installed.add('nromanov.dotrush');
        expect(resolve({ launchSettingsProfile: 'http', launchSettingsFilePath: 'other.json' })?.launchSettingsFilePath).toBe('other.json');
        expect(resolve({})?.launchSettingsFilePath).toBeUndefined();
        expect(resolve({ launchSettingsProfile: 'http', cwd: undefined })?.launchSettingsFilePath).toBeUndefined();
    });

    it('with a C# extension the configuration stays as it is (its debugger finds the file in cwd itself)', () => {
        installed.add('ms-dotnettools.csharp');
        installed.add('nromanov.dotrush');
        expect(resolve({ launchSettingsProfile: 'http' })?.launchSettingsFilePath).toBeUndefined();
    });
});
