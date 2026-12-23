// #135: any project can be the startup project, as in Visual Studio; F5 and Ctrl+F5 on a class library say Visual Studio's message and build nothing
const mockShowErrorMessage = jest.fn();
jest.mock('vscode', () => ({
    window: { showErrorMessage: (...args: unknown[]) => mockShowErrorMessage(...args) },
}), { virtual: true });
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { getStartupProject: () => null } }));

import { cannotStart, NotStartableStartupProvider, refuseToStart } from '../../../../services/debug/notStartable';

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
    beforeEach(() => mockShowErrorMessage.mockReset());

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

    it('refuseToStart (Start with Hot Reload) says it for a library and lets an application go', () => {
        expect(refuseToStart('/s/Data/Data.csproj', lookup)).toBe(true);
        expect(refuseToStart('/s/Web/Web.csproj', lookup)).toBe(false);
        expect(mockShowErrorMessage).toHaveBeenCalledTimes(1);
    });
});
