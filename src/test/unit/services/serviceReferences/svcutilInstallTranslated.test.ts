// The question to install dotnet-svcutil speaks VS Code's language, its buttons too (they were English in a Chinese VS Code)
const mockWindow = vi.hoisted(() => ({
    showQuickPick: vi.fn(),
    showInputBox: vi.fn(),
    showWarningMessage: vi.fn(),
    showErrorMessage: vi.fn(),
    showInformationMessage: vi.fn(),
    withProgress: vi.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    createOutputChannel: vi.fn(() => ({ appendLine: vi.fn(), show: vi.fn() })),
}));

vi.mock('vscode', () => ({
    window: mockWindow,
    workspace: { workspaceFolders: [] },
    ProgressLocation: { Notification: 15 },
    // Every translated text is marked, so one that skips the translation shows
    l10n: { t: (message: string) => `«${message}»` },
}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: vi.fn() } }));
vi.mock('../../../../services/debug/launch/targetFramework', () => ({ extractTargetFrameworks: vi.fn() }));
vi.mock('../../../../services/nuget/packageOperationsService', () => ({ PackageOperationsService: { installPackage: vi.fn() } }));
vi.mock('../../../../services/serviceReferences/svcutil', () => ({ runSvcutil: vi.fn() }));
vi.mock('../../../../services/tools/dotnetTools', () => ({ findTool: vi.fn(), installTool: vi.fn(), restoreTools: vi.fn() }));

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { findTool, installTool } from '../../../../services/tools/dotnetTools';
import { ensureSvcutil } from '../../../../services/serviceReferences/serviceReferenceService';

describe('installing dotnet-svcutil, in the language of VS Code', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (findTool as Mock).mockResolvedValue(undefined);
        (installTool as Mock).mockResolvedValue({ code: 0, output: '' });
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
