// After a clone: one message offering `dotnet tool restore` when the manifest's tools are not restored
const mockWindow = vi.hoisted(() => ({
    showInformationMessage: vi.fn(),
    showErrorMessage: vi.fn(),
    withProgress: vi.fn((_options: unknown, task: () => Promise<unknown>) => task()),
    createOutputChannel: vi.fn(() => ({ appendLine: vi.fn(), show: vi.fn() })),
}));
vi.mock('vscode', () => ({ window: mockWindow, workspace: { workspaceFolders: [] }, ProgressLocation: { Notification: 15 } }));
vi.mock('../../../../services/tools/dotnetTools', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/tools/dotnetTools')>('../../../../services/tools/dotnetTools')),
    restoreTools: vi.fn(),
    isToolRestored: vi.fn()
}));

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isToolRestored, restoreTools } from '../../../../services/tools/dotnetTools';
import { offerToolRestore, restoreToolsCommand } from '../../../../services/tools/toolRestoreOffer';

describe('offering dotnet tool restore', () => {
    let repo: string;
    beforeEach(() => {
        vi.clearAllMocks();
        repo = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-'));
        fs.writeFileSync(path.join(repo, 'dotnet-tools.json'), JSON.stringify({ version: 1, isRoot: true, tools: {
            'dotnet-ef': { version: '8.0.0', commands: ['dotnet-ef'] }, csharpier: { version: '1.0.0', commands: ['csharpier'] },
        } }));
        (restoreTools as Mock).mockResolvedValue({ code: 0, output: 'Restore was successful.' });
    });

    it('names the tools that are not restored and restores them when asked', async () => {
        (isToolRestored as Mock).mockImplementation((id: string) => id === 'csharpier');
        mockWindow.showInformationMessage.mockResolvedValueOnce('Restore Tools');
        await offerToolRestore(repo);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith(
            "The repository's tool manifest lists .NET tools that are not restored on this machine: dotnet-ef.", 'Restore Tools');
        expect(restoreTools).toHaveBeenCalledWith(repo, undefined, expect.any(AbortSignal));
    });

    it('says nothing when everything is restored, or there is no manifest', async () => {
        (isToolRestored as Mock).mockReturnValue(true);
        await offerToolRestore(repo);
        await offerToolRestore(fs.mkdtempSync(path.join(os.tmpdir(), 'none-')));
        expect(mockWindow.showInformationMessage).not.toHaveBeenCalled();
    });

    it('asks once per manifest in a session', async () => {
        (isToolRestored as Mock).mockReturnValue(false);
        mockWindow.showInformationMessage.mockResolvedValue(undefined);
        await offerToolRestore(repo);
        await offerToolRestore(repo);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledTimes(1);
        expect(restoreTools).not.toHaveBeenCalled();
    });

    it('the palette command restores and says how it went', async () => {
        expect(await restoreToolsCommand(repo)).toBe(true);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('The .NET tools are restored.');
        (restoreTools as Mock).mockResolvedValue({ code: 1, output: 'NU1301' });
        expect(await restoreToolsCommand(repo)).toBe(false);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('Restoring the .NET tools failed.', 'Show Output');
    });

    it('the palette command says when there is no tool manifest', async () => {
        expect(await restoreToolsCommand(fs.mkdtempSync(path.join(os.tmpdir(), 'none-')))).toBe(false);
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith('There is no tool manifest (dotnet-tools.json) for this solution.');
        expect(restoreTools).not.toHaveBeenCalled();
    });
});
