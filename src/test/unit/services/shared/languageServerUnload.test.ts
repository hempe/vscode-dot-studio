// Unload Project for the C# language server too, as in Visual Studio: the server gets a solution filter without the unloaded projects
// (probed 2026-12-08: the Roslyn server of the C# extension loads only the projects of a .slnf named in dotnet.defaultSolution)
import * as path from 'path';
import { languageServerFilterPath, unloadSetting } from '../../../../services/shared/languageServerUnload';

const folder = path.resolve('/repo');
const solution = path.join(folder, 'Contoso.slnx');
const filter = '.vs/Contoso/Contoso.slnf';

describe('the solution filter of the language server', () => {
    it('lives in .vs/<solution>/ of the workspace folder, like Visual Studio per-user state', () => {
        expect(languageServerFilterPath(folder, solution)).toBe(path.join(folder, '.vs', 'Contoso', 'Contoso.slnf'));
    });
});

describe('unloadSetting: what dotnet.defaultSolution should become', () => {
    it('points at the filter while projects are unloaded', () => {
        expect(unloadSetting({ folder, solution, unloaded: 1, configured: '', severalSolutions: false })).toEqual({ value: filter });
    });

    it('keeps the setting when it already points at the filter', () => {
        expect(unloadSetting({ folder, solution, unloaded: 2, configured: filter, severalSolutions: false })).toBe('keep');
    });

    it('after the last reload, removes it again (one solution: the C# extension finds it by itself)', () => {
        expect(unloadSetting({ folder, solution, unloaded: 0, configured: filter, severalSolutions: false })).toEqual({ value: undefined });
    });

    it('after the last reload with several solutions, names the solution itself', () => {
        expect(unloadSetting({ folder, solution, unloaded: 0, configured: filter, severalSolutions: true })).toEqual({ value: 'Contoso.slnx' });
    });

    it('leaves a setting of the user alone when nothing is unloaded', () => {
        expect(unloadSetting({ folder, solution, unloaded: 0, configured: 'other/Other.sln', severalSolutions: true })).toBe('keep');
    });

    it('a solution in a subfolder: paths relative to the workspace folder, forward slashes', () => {
        const nested = path.join(folder, 'src', 'App.sln');
        expect(unloadSetting({ folder, solution: nested, unloaded: 1, configured: '', severalSolutions: true })).toEqual({ value: '.vs/App/App.slnf' });
        expect(unloadSetting({ folder, solution: nested, unloaded: 0, configured: '.vs/App/App.slnf', severalSolutions: true })).toEqual({ value: 'src/App.sln' });
    });
});

describe('unloadSetting after the solution was renamed', () => {
    it("replaces the filter of the solution's old name while projects are unloaded", () => {
        expect(unloadSetting({ folder, solution, unloaded: 1, configured: '.vs/Old/Old.slnf', severalSolutions: false })).toEqual({ value: filter });
    });

    it("takes back the filter of the solution's old name after the last reload", () => {
        expect(unloadSetting({ folder, solution, unloaded: 0, configured: '.vs/Old/Old.slnf', severalSolutions: true })).toEqual({ value: 'Contoso.slnx' });
    });
});
