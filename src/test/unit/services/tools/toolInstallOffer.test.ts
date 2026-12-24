// Making sure a tool a feature needs is there: found, restored, or installed for the repository or globally after asking
const mockWindow = {
    showWarningMessage: jest.fn(),
    showErrorMessage: jest.fn(),
    showInformationMessage: jest.fn(),
    withProgress: jest.fn((_options: unknown, task: (progress: unknown, token: unknown) => Promise<unknown>) => task({ report: jest.fn() }, mockToken)),
    createOutputChannel: jest.fn(() => mockOutput),
};
const mockOutput = { appendLine: jest.fn(), show: jest.fn() };
// The Cancel of the progress notification
const cancelListeners: (() => void)[] = [];
const mockToken = { isCancellationRequested: false, onCancellationRequested: (listener: () => void) => { cancelListeners.push(listener); return { dispose: () => undefined }; } };
const mockWorkspace: { workspaceFolders: { uri: { fsPath: string } }[] } = { workspaceFolders: [] };

jest.mock('vscode', () => ({
    window: mockWindow,
    workspace: mockWorkspace,
    ProgressLocation: { Notification: 15 },
}), { virtual: true });
jest.mock('../../../../services/tools/dotnetTools', () => ({ findTool: jest.fn(), installTool: jest.fn(), restoreTools: jest.fn() }));

import { waitFor } from '@testing-library/react';
import { findTool, installTool, restoreTools } from '../../../../services/tools/dotnetTools';
import { ensureTool } from '../../../../services/tools/toolInstallOffer';

const QUESTION = 'Entity Framework needs dotnet-ef.';

describe('ensureTool', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        cancelListeners.length = 0;
        mockWorkspace.workspaceFolders = [{ uri: { fsPath: '/repo' } }];
        (installTool as jest.Mock).mockResolvedValue({ code: 0, output: 'installed' });
        (restoreTools as jest.Mock).mockResolvedValue({ code: 0, output: 'restored' });
    });

    it('returns where the tool is when it is there, without asking', async () => {
        (findTool as jest.Mock).mockResolvedValue({ id: 'dotnet-ef', scope: 'global', restored: true });
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo/src/Data', question: QUESTION })).toBe('global');
        expect(mockWindow.showWarningMessage).not.toHaveBeenCalled();
        expect(installTool).not.toHaveBeenCalled();
    });

    it('restores the tools of the manifest when it lists the tool but it is not restored (after a clone)', async () => {
        (findTool as jest.Mock).mockResolvedValue({ id: 'dotnet-ef', scope: 'local', restored: false });
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo/src/Data', question: QUESTION })).toBe('local');
        expect(restoreTools).toHaveBeenCalledWith('/repo/src/Data', undefined, expect.any(AbortSignal));
        expect(mockWindow.showWarningMessage).not.toHaveBeenCalled();
    });

    it('reports a failed restore', async () => {
        (findTool as jest.Mock).mockResolvedValue({ id: 'dotnet-ef', scope: 'local', restored: false });
        (restoreTools as jest.Mock).mockResolvedValue({ code: 1, output: 'NU1301' });
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo', question: QUESTION })).toBeUndefined();
        expect(mockOutput.appendLine).toHaveBeenCalledWith('NU1301');
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Restoring the .NET tools failed.', 'Show Output');
    });

    it('asks, and installs into the repository\'s manifest (created in the workspace folder when missing)', async () => {
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install for this Repository');
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo/src/Data', question: QUESTION })).toBe('local');
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith(QUESTION, { modal: true }, 'Install for this Repository', 'Install Globally');
        expect(installTool).toHaveBeenCalledWith('dotnet-ef', 'local', expect.objectContaining({ cwd: '/repo/src/Data', manifestDir: '/repo' }));
        expect(mockOutput.appendLine).toHaveBeenCalledWith('installed');
    });

    it('an install waiting for a feed that does not answer can be cancelled: the process is stopped, no failure is reported', async () => {
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
        (installTool as jest.Mock).mockImplementation((_id: string, _scope: string, options: { signal: AbortSignal }) => new Promise(resolve => {
            options.signal.addEventListener('abort', () => resolve({ code: 1, output: '', cancelled: true }));
        }));
        const ensured = ensureTool({ packageId: 'dotnet-ef', cwd: '/repo', question: QUESTION });
        await waitFor(() => expect(installTool).toHaveBeenCalled());
        expect(mockWindow.withProgress).toHaveBeenCalledWith(expect.objectContaining({ cancellable: true }), expect.any(Function));
        cancelListeners.forEach(cancel => cancel());

        expect(await ensured).toBeUndefined();
        expect(mockWindow.showErrorMessage).not.toHaveBeenCalled();
    });

    it('a tool restore can be cancelled too', async () => {
        (findTool as jest.Mock).mockResolvedValue({ id: 'dotnet-ef', scope: 'local', restored: false });
        (restoreTools as jest.Mock).mockImplementation((_cwd: string, _run: unknown, signal: AbortSignal) => new Promise(resolve => {
            signal.addEventListener('abort', () => resolve({ code: 1, output: '', cancelled: true }));
        }));
        const ensured = ensureTool({ packageId: 'dotnet-ef', cwd: '/repo', question: QUESTION });
        await waitFor(() => expect(restoreTools).toHaveBeenCalled());
        cancelListeners.forEach(cancel => cancel());

        expect(await ensured).toBeUndefined();
        expect(mockWindow.showErrorMessage).not.toHaveBeenCalled();
    });

    it('installs globally when asked', async () => {
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo', question: QUESTION })).toBe('global');
        expect(installTool).toHaveBeenCalledWith('dotnet-ef', 'global', expect.objectContaining({ cwd: '/repo', manifestDir: '/repo' }));
    });

    it('creates the manifest next to the project when it is outside every workspace folder', async () => {
        mockWorkspace.workspaceFolders = [];
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install for this Repository');
        await ensureTool({ packageId: 'dotnet-ef', cwd: '/elsewhere/App', question: QUESTION });
        expect(installTool).toHaveBeenCalledWith('dotnet-ef', 'local', expect.objectContaining({ cwd: '/elsewhere/App', manifestDir: '/elsewhere/App' }));
    });

    it('installs nothing when the question is closed', async () => {
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce(undefined);
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo', question: QUESTION })).toBeUndefined();
        expect(installTool).not.toHaveBeenCalled();
    });

    it('reports a failed install with a button to the output', async () => {
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install for this Repository');
        (installTool as jest.Mock).mockResolvedValue({ code: 1, output: 'no network' });
        mockWindow.showErrorMessage.mockResolvedValueOnce('Show Output');
        expect(await ensureTool({ packageId: 'dotnet-ef', cwd: '/repo', question: QUESTION })).toBeUndefined();
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Installing dotnet-ef failed.', 'Show Output');
        await waitFor(() => expect(mockOutput.show).toHaveBeenCalled());
    });

    it('writes to the output the caller gives', async () => {
        const own = { appendLine: jest.fn(), show: jest.fn() };
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
        await ensureTool({ packageId: 'dotnet-svcutil', cwd: '/repo', question: QUESTION, output: () => own });
        expect(own.appendLine).toHaveBeenCalledWith('installed');
        expect(mockOutput.appendLine).not.toHaveBeenCalled();
    });

    it('scopes: only the allowed ones are offered, and a tool found in another scope does not count (the Aspire CLI must be on PATH)', async () => {
        (findTool as jest.Mock).mockResolvedValue({ id: 'aspire.cli', scope: 'local', restored: true });
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
        expect(await ensureTool({ packageId: 'Aspire.Cli', cwd: '/repo', question: QUESTION, scopes: ['global'] })).toBe('global');
        expect(mockWindow.showWarningMessage).toHaveBeenCalledWith(QUESTION, { modal: true }, 'Install Globally');
        expect(installTool).toHaveBeenCalledWith('Aspire.Cli', 'global', expect.objectContaining({ cwd: '/repo', manifestDir: '/repo' }));
    });

    it('a found tool of an allowed scope is used', async () => {
        (findTool as jest.Mock).mockResolvedValue({ id: 'aspire.cli', scope: 'global', restored: true });
        expect(await ensureTool({ packageId: 'Aspire.Cli', cwd: '/repo', question: QUESTION, scopes: ['global'] })).toBe('global');
        expect(mockWindow.showWarningMessage).not.toHaveBeenCalled();
    });

    it('installs the version asked for', async () => {
        (findTool as jest.Mock).mockResolvedValue(undefined);
        mockWindow.showWarningMessage.mockResolvedValueOnce('Install Globally');
        await ensureTool({ packageId: 'Aspire.Cli', cwd: '/repo', question: QUESTION, scopes: ['global'], version: '17.0.2' });
        expect(installTool).toHaveBeenCalledWith('Aspire.Cli', 'global', expect.objectContaining({ cwd: '/repo', manifestDir: '/repo', version: '17.0.2' }));
    });
});
