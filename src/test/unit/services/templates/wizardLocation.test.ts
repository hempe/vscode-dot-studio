// The Location of "Create a New Project" in a folder opened on Windows: VS Code gives the folder as c:\... (Uri.fsPath);
// the wizard shows it as Windows and Visual Studio do, C:\...

const mockFolders: { uri: { fsPath: string } }[] = [];
vi.mock('vscode', () => ({
    env: { language: 'en' },
    window: { createOutputChannel: () => ({ appendLine: () => { } }) },
    workspace: { get workspaceFolders() { return mockFolders; } },
}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/templates/templateCache', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/templates/templateCache')>('../../../../services/templates/templateCache')),
    readTemplates: async () => []
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { newSolutionWizard } from '../../../../services/templates/templateService';

describe('Create a New Project: the location', () => {
    beforeEach(() => { mockFolders.length = 0; });

    it('is the opened folder with the drive letter in upper case', async () => {
        mockFolders.push({ uri: { fsPath: 'c:\\Users\\me\\AppData\\Local\\Temp\\empty' } });
        expect((await newSolutionWizard()).location).toBe('C:\\Users\\me\\AppData\\Local\\Temp\\empty');
    });

    it('is the opened folder as it is elsewhere', async () => {
        mockFolders.push({ uri: { fsPath: '/home/me/empty' } });
        expect((await newSolutionWizard()).location).toBe('/home/me/empty');
    });
});
