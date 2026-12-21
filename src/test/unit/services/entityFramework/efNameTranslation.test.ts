// #85: the refusal of a migration name is translated like every message (VS Code's l10n), not plain English
jest.mock('vscode', () => ({ l10n: { t: (message: string) => `[zh] ${message}` } }), { virtual: true });
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { getStartupProject: () => null } }));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));

import { EfDeps, runEfAction } from '../../../../services/entityFramework/efCommands';

describe('Add Migration name refusal', () => {
    it('goes through the translation for an empty and an invalid name; a class name passes', async () => {
        let validate: ((value: string) => string | undefined) | undefined;
        const deps = {
            ensureTool: async () => true,
            isExecutable: () => true,
            solutionStartup: () => null,
            framework: () => undefined,
            askName: async (check: (value: string) => string | undefined) => { validate = check; return undefined; },
        } as unknown as EfDeps;
        await runEfAction('addMigration', '/w/Web/Web.csproj', deps);
        expect(validate?.('')).toBe('[zh] Enter a name');
        expect(validate?.('Add Orders')).toBe('[zh] Use letters, digits and underscores, not starting with a digit (the name becomes a class name)');
        expect(validate?.('AddOrders_2')).toBeUndefined();
    });
});
