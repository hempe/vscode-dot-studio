// A solution folder name that is taken is refused in VS Code's language (in a Chinese VS Code the message of Add Solution Folder ended in
// English: 'Error adding solution folder: Error: Solution folder "src" already exists', found by check-chinese.mjs, now the chain's language tours)
const mockWindow = vi.hoisted(() => ({ showErrorMessage: vi.fn(), showInputBox: vi.fn() }));

vi.mock('vscode', () => ({
    window: mockWindow,
    // Every translated text is marked, so one that skips the translation shows
    l10n: { t: (message: string, ...args: string[]) => `«${message.replace(/\{(\d+)\}/g, (_, i: string) => args[Number(i)])}»` },
}));
vi.mock('../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: vi.fn() } }));

import { describe, expect, it, vi, type Mock } from "vitest";

import { SolutionXFileEditor } from '../../../parsers/solutionXFileEditor';
import { SolutionService } from '../../../services/solution/solutionService';
import { handleAddSolutionFolder } from '../../../services/solution/actions/solutionFileActions';
import { NodeId } from '../../../services/solution/nodeIdService';

const sample = `<Solution>
  <Folder Name="/Deep/" />
  <Folder Name="/src/" />
</Solution>
`;

describe('a taken solution folder name, in the language of VS Code', () => {
    it('is refused by the .slnx editor with a translated message (add, rename, move)', () => {
        expect(() => SolutionXFileEditor.addFolder(sample, ['src'])).toThrow('«Solution folder "src" already exists»');
        expect(() => SolutionXFileEditor.renameFolder(sample, ['Deep'], 'src')).toThrow('«Solution folder "src" already exists»');
        const nested = sample.replace('<Folder Name="/src/" />', '<Folder Name="/src/" />\n  <Folder Name="/src/Deep/" />');
        expect(() => SolutionXFileEditor.moveFolder(nested, ['Deep'], ['src'])).toThrow('«Solution folder "Deep" already exists there»');
    });

    it('is shown by Add Solution Folder without an English "Error:" in the middle', async () => {
        (SolutionService.getActiveSolution as Mock).mockReturnValue({
            addSolutionFolder: vi.fn().mockRejectedValue(new Error('«Solution folder "src" already exists»')),
        });
        mockWindow.showInputBox.mockResolvedValue('src');
        await handleAddSolutionFolder({ type: 'solution', path: '/ws/Contoso.slnx' } as unknown as NodeId);
        expect(mockWindow.showErrorMessage).toHaveBeenCalledWith('«Error adding solution folder: «Solution folder "src" already exists»»');
    });
});
