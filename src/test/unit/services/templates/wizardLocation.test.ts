// The Location of "Create a New Project" in a folder opened on Windows: VS Code gives the folder as c:\... (Uri.fsPath);
// the wizard shows it as Windows and Visual Studio do, C:\...

const mockFolders: { uri: { fsPath: string } }[] = [];
jest.mock('vscode', () => ({
    env: { language: 'en' },
    window: { createOutputChannel: () => ({ appendLine: () => { } }) },
    workspace: { get workspaceFolders() { return mockFolders; } },
}), { virtual: true });
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
jest.mock('../../../../services/templates/templateCache', () => ({
    ...jest.requireActual('../../../../services/templates/templateCache'),
    readTemplates: async () => [],
}));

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
