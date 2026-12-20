const mockMessage = jest.fn();
const mockPick = jest.fn();
jest.mock('vscode', () => ({
    window: {
        showInformationMessage: (message: string) => mockMessage(message),
        showQuickPick: (items: unknown[]) => mockPick(items),
    },
}), { virtual: true });
const mockActiveSolution = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { updateStartupConfiguration: (...args: unknown[]) => mockUpdate(...args) } }));
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockActiveSolution(),
        getAllFrameworks: () => [], isFrameworkSupported: (framework: string) => !framework.startsWith('net4'),
        getFrameworkDisplayName: (framework: string) => framework,
    },
}));
const mockChoice = jest.fn();
jest.mock('../../../../services/project/frameworkChoice', () => ({ FrameworkChoice: { set: (...args: unknown[]) => mockChoice(...args) } }));

import { FrameworkDropdownService } from '../../../../services/debug/frameworkDropdownService';
import { selectFramework } from '../../../../services/debug/frameworkPicker';

describe('FrameworkDropdownService', () => {
    const projects = new Map<string, { frameworks: string[] }>([
        ['/s/Web/Web.csproj', { frameworks: ['net10.0'] }],
        ['/s/Lib/Lib.csproj', { frameworks: ['net472', 'net10.0', 'net8.0'] }],
    ]);
    const service = (startup = '/s/Web/Web.csproj') => {
        const result = new FrameworkDropdownService();
        result.setSolution({ projects, getStartupProject: () => startup, solutionPath: '/s/App.sln', solutionFile: undefined, getActiveFramework: () => null } as never);
        return result;
    };
    beforeEach(() => { mockUpdate.mockReset(); mockChoice.mockReset(); });

    describe('Select Framework', () => {
        beforeEach(() => {
            mockActiveSolution.mockReturnValue({});
            mockMessage.mockReset();
            mockPick.mockReset();
        });

        it('asks for a solution before looking up frameworks', async () => {
            mockActiveSolution.mockReturnValue(undefined);
            await selectFramework(service());
            expect(mockMessage).toHaveBeenCalledWith('Open a solution first.');
            expect(mockPick).not.toHaveBeenCalled();
        });

        it('explains why an open solution has no choices', async () => {
            const empty = new FrameworkDropdownService();
            empty.setSolution({ projects: new Map(), solutionFile: {}, getActiveFramework: () => null } as never);
            await selectFramework(empty);
            expect(mockMessage).toHaveBeenCalledWith('No project in this solution specifies a target framework.');
            expect(mockPick).not.toHaveBeenCalled();
        });

        it('still applies the chosen framework when options exist', async () => {
            mockPick.mockResolvedValue({ label: 'net10.0' });
            await selectFramework(service());
            expect(mockMessage).not.toHaveBeenCalled();
            expect(mockPick).toHaveBeenCalledTimes(1);
            expect(mockChoice).toHaveBeenCalledWith('/s/App.sln', 'net10.0');
        });
    });

    it('lists the frameworks of every project, not only of the startup project', () => {
        expect(service().getFrameworkOptions().map(option => option.label)).toEqual(['Auto', 'net10.0', 'net8.0', 'net472']);
    });

    it('remembers the choice for the solution, and F5 follows when the startup project targets it', async () => {
        await service().setActiveFramework('net10.0');
        expect(mockChoice).toHaveBeenCalledWith('/s/App.sln', 'net10.0');
        expect(mockUpdate).toHaveBeenCalledWith('/s/Web/Web.csproj', 'net10.0');
    });

    it('leaves the startup project alone when it does not target the framework', async () => {
        await service().setActiveFramework('net472');
        expect(mockChoice).toHaveBeenCalledWith('/s/App.sln', 'net472');
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('Auto forgets the choice and lets the startup project pick', async () => {
        await service().setActiveFramework(undefined);
        expect(mockChoice).toHaveBeenCalledWith('/s/App.sln', undefined);
        expect(mockUpdate).toHaveBeenCalledWith('/s/Web/Web.csproj', undefined);
    });
});
