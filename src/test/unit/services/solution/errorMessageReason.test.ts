// A failed action shows its reason, not the Error object: in a Chinese VS Code the message read
// '移除解决方案项时出错: Error: <English reason>' ("Error:" from String(error), the reason from our own code in English)
const mockWindow = vi.hoisted(() => ({ showErrorMessage: vi.fn(), showWarningMessage: vi.fn(), showOpenDialog: vi.fn() }));

vi.mock('vscode', () => ({
    window: mockWindow,
    // Every translated text is marked, so one that skips the translation shows
    l10n: { t: (message: string, ...args: string[]) => `«${message.replace(/\{(\d+)\}/g, (_, i: string) => args[Number(i)])}»` },
}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: vi.fn() } }));

import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { SolutionXFileEditor } from '../../../../parsers/solutionXFileEditor';
import { SolutionService } from '../../../../services/solution/solutionService';
import { handleAddSolutionItem, handleRemoveSolutionItem } from '../../../../services/solution/actions/solutionFileActions';
import { NodeId } from '../../../../services/solution/nodeIdService';

const sample = `<Solution>
  <Folder Name="/Solution Items/">
    <File Path="README.md" />
  </Folder>
  <Project Path="App/App.csproj" />
</Solution>
`;

beforeEach(() => { vi.clearAllMocks(); });

describe('the reason of a failed solution action', () => {
    it('is shown without "Error:" (Remove Solution Item)', async () => {
        (SolutionService.getActiveSolution as Mock).mockReturnValue({
            removeSolutionItem: vi.fn().mockRejectedValue(new Error('EACCES: permission denied')),
        });
        mockWindow.showWarningMessage.mockResolvedValue('«Remove»');
        await handleRemoveSolutionItem({ type: 'solutionItem', path: '/ws/README.md' } as unknown as NodeId);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('«Error removing solution item: EACCES: permission denied»');
    });

    it('comes from the .slnx editor in the language of VS Code (an item or project already there)', async () => {
        expect(() => SolutionXFileEditor.addFile(sample, ['Solution Items'], 'README.md'))
            .toThrow('«"README.md" is already in solution folder "Solution Items"»');
        expect(() => SolutionXFileEditor.addProject(sample, [], 'App/App.csproj')).toThrow('«"App/App.csproj" is already in the solution»');

        (SolutionService.getActiveSolution as Mock).mockReturnValue({
            addSolutionItem: vi.fn().mockRejectedValue(new Error('«"README.md" is already in solution folder "Solution Items"»')),
        });
        mockWindow.showOpenDialog.mockResolvedValue([{ fsPath: '/ws/README.md' }]);
        await handleAddSolutionItem({ type: 'solutionFolder', guid: '{F}', path: '/ws/Contoso.slnx' } as unknown as NodeId);
        const shown = mockWindow.showErrorMessage.mock.calls[0][0] as string;
        expect(shown).toBe('«Error adding solution item: «"README.md" is already in solution folder "Solution Items"»»');
        expect(shown).not.toContain('Error:');
    });
});
