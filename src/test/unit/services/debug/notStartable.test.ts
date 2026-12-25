// #135: any project can be the startup project, as in Visual Studio; F5 and Ctrl+F5 on a class library say Visual Studio's message and build nothing
const mockShowErrorMessage = vi.fn();
vi.mock('vscode', () => ({
    window: { showErrorMessage: (...args: unknown[]) => mockShowErrorMessage(...args) },
}), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { getStartupProject: () => null } }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { cannotStart, NotStartableStartupProvider, refusedAsStartup, refuseToStart } from '../../../../services/debug/notStartable';

const library = { kind: 'dotnet', hasExecutableOutput: false };
const app = { kind: 'dotnet', hasExecutableOutput: true };
const projects: Record<string, { kind: string; hasExecutableOutput: boolean }> = {
    '/s/Data/Data.csproj': library,
    '/s/Web/Web.csproj': app,
    '/s/Db/Db.sqlproj': { kind: 'msbuild', hasExecutableOutput: false },
};
const lookup = (projectPath: string) => projects[projectPath];
const startup = { name: 'Startup', type: 'coreclr', request: 'launch', program: '${workspaceFolder}/Data/bin/Debug/net10.0/Data.dll', preLaunchTask: 'StartupPreBuild' };

describe('a class library as startup project', () => {
    beforeEach(() => { mockShowErrorMessage.mockReset(); });

    it('cannot start: a .NET project without executable output; an application, an MTP test project (an exe) and unknown projects can', () => {
        expect(cannotStart(library)).toBe(true);
        expect(cannotStart(app)).toBe(false);
        expect(cannotStart(undefined)).toBe(false);
        expect(cannotStart({ kind: 'msbuild', hasExecutableOutput: false })).toBe(false);
    });

    it('F5 on it ends the launch before its build, with Visual Studio\'s message in a modal dialog', () => {
        const provider = new NotStartableStartupProvider(() => '/s/Data/Data.csproj', lookup);
        expect(provider.resolveDebugConfiguration(undefined, startup)).toBeUndefined();
        expect(mockShowErrorMessage).toHaveBeenCalledWith(
            'A project with an Output Type of Class Library cannot be started directly.',
            { modal: true, detail: 'In order to debug this project, add an executable project to this solution which references the library project. Set the executable project as the startup project.' });
    });

    it('Ctrl+F5 (noDebug) too', () => {
        const provider = new NotStartableStartupProvider(() => '/s/Data/Data.csproj', lookup);
        expect(provider.resolveDebugConfiguration(undefined, { ...startup, noDebug: true })).toBeUndefined();
        expect(mockShowErrorMessage).toHaveBeenCalledTimes(1);
    });

    it('an application as startup project starts as before', () => {
        const provider = new NotStartableStartupProvider(() => '/s/Web/Web.csproj', lookup);
        expect(provider.resolveDebugConfiguration(undefined, startup)).toBe(startup);
        expect(mockShowErrorMessage).not.toHaveBeenCalled();
    });

    it('other configurations are left alone (a user\'s own, Start New Instance of a project)', () => {
        const provider = new NotStartableStartupProvider(() => '/s/Data/Data.csproj', lookup);
        const own = { ...startup, name: 'Data' };
        expect(provider.resolveDebugConfiguration(undefined, own)).toBe(own);
        const attach = { ...startup, request: 'attach' };
        expect(provider.resolveDebugConfiguration(undefined, attach)).toBe(attach);
        expect(mockShowErrorMessage).not.toHaveBeenCalled();
    });

    it('without a startup project nothing is refused', () => {
        expect(new NotStartableStartupProvider(() => null, lookup).resolveDebugConfiguration(undefined, startup)).toBe(startup);
        expect(refuseToStart(undefined, lookup)).toBe(false);
    });

    it('refusedAsStartup tells, without a word, whether the Startup configuration will be refused (left to it by the provider without a C# extension)', () => {
        expect(refusedAsStartup(startup, () => '/s/Data/Data.csproj', lookup)).toBe(true);
        expect(refusedAsStartup(startup, () => '/s/Web/Web.csproj', lookup)).toBe(false);
        expect(refusedAsStartup({ ...startup, name: 'Data' }, () => '/s/Data/Data.csproj', lookup)).toBe(false);
        expect(refusedAsStartup(startup, () => null, lookup)).toBe(false);
        expect(mockShowErrorMessage).not.toHaveBeenCalled();
    });

    it('refuseToStart (Start with Hot Reload) says it for a library and lets an application go', () => {
        expect(refuseToStart('/s/Data/Data.csproj', lookup)).toBe(true);
        expect(refuseToStart('/s/Web/Web.csproj', lookup)).toBe(false);
        expect(mockShowErrorMessage).toHaveBeenCalledTimes(1);
    });
});

describe('a Windows app (WPF, Windows Forms) as startup project on Linux and macOS', () => {
    beforeEach(() => { mockShowErrorMessage.mockReset(); });
    const wpf = { kind: 'dotnet', hasExecutableOutput: true, frameworks: ['net10.0-windows'], name: 'Shop.Wpf' };
    const both = { kind: 'dotnet', hasExecutableOutput: true, frameworks: ['net10.0', 'net10.0-windows'], name: 'Both' };
    const lookupWindows = (projectPath: string) => ({ '/s/Wpf/Shop.Wpf.csproj': wpf, '/s/Both/Both.csproj': both } as Record<string, typeof wpf>)[projectPath];
    const linux = () => ({ platform: 'linux' as const });

    it('F5 and Ctrl+F5 end before the build with a clear message: the app runs only on Windows', () => {
        const provider = new NotStartableStartupProvider(() => '/s/Wpf/Shop.Wpf.csproj', lookupWindows, linux);
        expect(provider.resolveDebugConfiguration(undefined, startup)).toBeUndefined();
        expect(provider.resolveDebugConfiguration(undefined, { ...startup, noDebug: true })).toBeUndefined();
        expect(mockShowErrorMessage).toHaveBeenCalledWith('Shop.Wpf runs only on Windows.', { modal: true, detail: expect.stringContaining('to run or debug it, use Windows') });
    });

    it('macOS too; on Windows it starts', () => {
        expect(refuseToStart('/s/Wpf/Shop.Wpf.csproj', lookupWindows, () => ({ platform: 'darwin' }))).toBe(true);
        expect(refuseToStart('/s/Wpf/Shop.Wpf.csproj', lookupWindows, () => ({ platform: 'win32' }))).toBe(false);
    });

    it('a project that also targets a cross-platform framework starts it, unless the chosen framework is the Windows one', () => {
        expect(refuseToStart('/s/Both/Both.csproj', lookupWindows, linux)).toBe(false);
        expect(refuseToStart('/s/Both/Both.csproj', lookupWindows, () => ({ platform: 'linux', framework: 'net10.0-windows' }))).toBe(true);
    });
});
