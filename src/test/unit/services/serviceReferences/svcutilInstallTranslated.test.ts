// The question to install dotnet-svcutil speaks VS Code's language, its buttons too (they were English in a Chinese VS Code)
const mockWindow = {
    showQuickPick: jest.fn(),
    showInputBox: jest.fn(),
    showWarningMessage: jest.fn(),
    showErrorMessage: jest.fn(),
    showInformationMessage: jest.fn(),
    withProgress: jest.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    createOutputChannel: jest.fn(() => ({ appendLine: jest.fn(), show: jest.fn() })),
};

jest.mock('vscode', () => ({
    window: mockWindow,
    workspace: { workspaceFolders: [] },
    ProgressLocation: { Notification: 15 },
    // Every translated text is marked, so one that skips the translation shows
    l10n: { t: (message: string) => `«${message}»` },
}), { virtual: true });
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: jest.fn() } }));
jest.mock('../../../../services/debug/launch/targetFramework', () => ({ extractTargetFrameworks: jest.fn() }));
jest.mock('../../../../services/nuget/packageOperationsService', () => ({ PackageOperationsService: { installPackage: jest.fn() } }));
jest.mock('../../../../services/serviceReferences/svcutil', () => ({ runSvcutil: jest.fn() }));
jest.mock('../../../../services/tools/dotnetTools', () => ({ findTool: jest.fn(), installTool: jest.fn(), restoreTools: jest.fn() }));

import { findTool, installTool } from '../../../../services/tools/dotnetTools';
import { ensureSvcutil } from '../../../../services/serviceReferences/serviceReferenceService';

describe('installing dotnet-svcutil, in the language of VS Code', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (findTool as jest.Mock).mockResolvedValue(undefined);
        (installTool as jest.Mock).mockResolvedValue({ code: 0, output: '' });
    });

    it('offers translated buttons', async () => {
        mockWindow.showWarningMessage.mockResolvedValueOnce(undefined);
        await ensureSvcutil('/repo/App');
        const buttons = mockWindow.showWarningMessage.mock.calls[0].slice(2);
        expect(buttons).toEqual(['«Install for this Repository»', '«Install Globally»']);
    });

    it('installs globally when the translated Install Globally is chosen', async () => {
        mockWindow.showWarningMessage.mockResolvedValueOnce('«Install Globally»');
        await ensureSvcutil('/repo/App');
        expect(installTool).toHaveBeenCalledWith('dotnet-svcutil', 'global', { cwd: '/repo/App', manifestDir: '/repo/App', signal: expect.any(AbortSignal) });
    });
});
