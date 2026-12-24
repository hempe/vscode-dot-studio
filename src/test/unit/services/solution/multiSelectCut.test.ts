// Cut on several selected nodes: projects and solution folders go to the solution clipboard (Paste moves them in the solution),
// never to the file clipboard (a Paste into a folder would move the .csproj files on disk)
vi.mock('vscode', () => ({
    window: { showWarningMessage: async () => undefined, showErrorMessage: async () => undefined },
    workspace: { fs: {} },
    Uri: { file: (p: string) => ({ fsPath: p }) },
    l10n: { t: (message: string) => message },
}), { virtual: true });
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleMultiAction } from '../../../../services/solution/actions/multiSelect';
import { clipboard, solutionClipboard } from '../../../../services/solution/actions/fileActions';
import { NodeIdService } from '../../../../services/solution/nodeIdService';

describe('Cut on a multi-selection', () => {
    beforeEach(() => { clipboard.current = null; solutionClipboard.current = []; });

    it('two projects go to the solution clipboard, the file clipboard stays empty', async () => {
        const ids = [NodeIdService.generateProjectId('/repo/A/A.csproj'), NodeIdService.generateProjectId('/repo/B/B.csproj')];
        await handleMultiAction('cut', ids);
        expect(solutionClipboard.current).toEqual(ids);
        expect(clipboard.current).toBeNull();
    });

    it('files go to the file clipboard and empty the solution clipboard', async () => {
        solutionClipboard.current = [NodeIdService.generateProjectId('/repo/A/A.csproj')];
        await handleMultiAction('cut', [NodeIdService.generateFileId('/repo/A/X.cs'), NodeIdService.generateFileId('/repo/A/Y.cs')]);
        expect(clipboard.current).toEqual({ paths: ['/repo/A/X.cs', '/repo/A/Y.cs'], operation: 'cut' });
        expect(solutionClipboard.current).toEqual([]);
    });
});
