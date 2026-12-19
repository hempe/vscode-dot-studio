// The C# language server loads the solution the Solution Explorer shows, as in Visual Studio where one solution is open for everything
import * as path from 'path';
import { LanguageServerSolutionDeps, syncLanguageServerSolution } from '../../../../services/shared/languageServerSolution';

const root = path.resolve('/repo');
const app = path.join(root, 'App.slnx');
const tools = path.join(root, 'tools', 'Tools.sln');

function deps(overrides: Partial<LanguageServerSolutionDeps> = {}) {
    const calls = { asked: [] as string[], written: [] as [string, string][], restarts: 0, opened: [] as string[] };
    const d: LanguageServerSolutionDeps = {
        csharpExtension: true,
        useOmnisharp: false,
        workspaceFolders: [root],
        solutionsInWorkspace: [app, tools],
        configured: () => '',
        ask: async name => { calls.asked.push(name); return true; },
        write: async (folder, value) => { calls.written.push([folder, value]); },
        open: async solution => { calls.restarts++; calls.opened.push(solution); },
        ...overrides,
    };
    return { d, calls };
}

describe('the C# language server follows the solution of the Solution Explorer', () => {
    it('asks, then sets dotnet.defaultSolution (relative, forward slashes) and has the running server open that solution', async () => {
        const { d, calls } = deps();
        await syncLanguageServerSolution(tools, d);
        expect(calls.asked).toEqual(['Tools.sln']);
        expect(calls.written).toEqual([[root, 'tools/Tools.sln']]);
        // the server reads the setting only at its first start: a restart alone reopened the solution it had (#47)
        expect(calls.opened).toEqual([tools]);
    });

    it('changes nothing when the answer is no', async () => {
        const { d, calls } = deps({ ask: async () => false });
        await syncLanguageServerSolution(tools, d);
        expect(calls.written).toEqual([]);
        expect(calls.restarts).toBe(0);
    });

    it('asks nothing when the setting already names this solution', async () => {
        const { d, calls } = deps({ configured: () => 'tools/Tools.sln' });
        await syncLanguageServerSolution(tools, d);
        expect(calls.asked).toEqual([]);
    });

    it('asks nothing when the workspace has only this solution (the C# extension opens it anyway)', async () => {
        const { d, calls } = deps({ solutionsInWorkspace: [app] });
        await syncLanguageServerSolution(app, d);
        expect(calls.asked).toEqual([]);
    });

    it('asks nothing without a C# extension, or with OmniSharp', async () => {
        for (const overrides of [{ csharpExtension: false }, { useOmnisharp: true }]) {
            const { d, calls } = deps(overrides);
            await syncLanguageServerSolution(tools, d);
            expect(calls.asked).toEqual([]);
        }
    });

    it('asks nothing for a solution outside the workspace folders (a temporary solution)', async () => {
        const { d, calls } = deps();
        await syncLanguageServerSolution(path.resolve('/elsewhere/Temp.slnx'), d);
        expect(calls.asked).toEqual([]);
    });
});
