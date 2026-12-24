import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// The messages go through VS Code's l10n: marked here, so a test sees that they are translated
vi.mock('vscode', () => ({
    l10n: { t: (message: string, ...args: string[]) => 'T:' + message.replace(/\{(\d+)\}/g, (_m, i: string) => args[Number(i)]) },
}), { virtual: true });
import { isSolutionFilter, readSolutionFilter, retargetSolutionFilter, solutionFilterContent } from '../../../../services/solution/solutionFilter';

const root = path.resolve('/repo');
const files = (map: Record<string, string>) => async (file: string) => {
    const hit = map[path.normalize(file)];
    if (hit === undefined) { throw Object.assign(new Error(`ENOENT ${file}`), { code: 'ENOENT' }); }
    return hit;
};
const exists = (...paths: string[]) => (file: string) => paths.map(p => path.normalize(p)).includes(path.normalize(file));

// Visual Studio's format (Microsoft Learn, "Solution filters in MSBuild"): the solution path is relative to the filter,
// the project paths relative to the solution, with escaped backslashes
describe('readSolutionFilter', () => {
    const sln = path.join(root, 'Contoso.sln');
    const filter = path.join(root, 'filters', 'Web.slnf');

    it('resolves the solution relative to the filter and the projects relative to the solution', async () => {
        const content = JSON.stringify({ solution: { path: '..\\Contoso.sln', projects: ['src\\Web\\Web.csproj', 'src/Core/Core.csproj'] } });
        const read = await readSolutionFilter(filter, files({ [filter]: content }), exists(sln));
        expect(read).toEqual({
            solutionPath: sln,
            projects: [path.join(root, 'src', 'Web', 'Web.csproj'), path.join(root, 'src', 'Core', 'Core.csproj')],
        });
    });

    it('reads a filter saved as UTF-8 with a byte order mark (Notepad, PowerShell 5), as MSBuild does (#35)', async () => {
        const content = '\uFEFF' + JSON.stringify({ solution: { path: '..\\Contoso.sln', projects: ['src\\Web\\Web.csproj'] } });
        const read = await readSolutionFilter(filter, files({ [filter]: content }), exists(sln));
        expect(read).toEqual({ solutionPath: sln, projects: [path.join(root, 'src', 'Web', 'Web.csproj')] });
    });

    it('takes an absolute solution path as it is', async () => {
        const content = JSON.stringify({ solution: { path: sln, projects: [] } });
        expect((await readSolutionFilter(filter, files({ [filter]: content }), exists(sln))).solutionPath).toBe(sln);
    });

    it('says why it refuses a filter in the user\'s language', async () => {
        await expect(readSolutionFilter(filter, files({ [filter]: '{"solution":{}}' }), exists(sln))).rejects.toThrow('T:Web.slnf has no solution.path');
        const content = JSON.stringify({ solution: { path: 'Gone.sln', projects: [] } });
        await expect(readSolutionFilter(filter, files({ [filter]: content }), exists(sln))).rejects.toThrow('T:Web.slnf: Gone.sln not found');
    });

    it('refuses a filter without a solution path, with invalid JSON, or whose solution is missing', async () => {
        await expect(readSolutionFilter(filter, files({ [filter]: '{"solution":{}}' }), exists(sln))).rejects.toThrow('solution.path');
        await expect(readSolutionFilter(filter, files({ [filter]: '{' }), exists(sln))).rejects.toThrow();
        const content = JSON.stringify({ solution: { path: 'Gone.sln', projects: [] } });
        await expect(readSolutionFilter(filter, files({ [filter]: content }), exists(sln))).rejects.toThrow('Gone.sln');
    });
});

describe('retargetSolutionFilter', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-slnf-')); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    it('retargets a filter saved with a byte order mark and keeps the mark (#35)', async () => {
        const filter = path.join(dir, 'Web.slnf');
        fs.writeFileSync(filter, '\uFEFF{\n  "solution": {\n    "path": "App.sln",\n    "projects": []\n  }\n}\n');

        const { after } = await retargetSolutionFilter(filter, path.join(dir, 'Shop.sln'));

        expect(after.charCodeAt(0)).toBe(0xFEFF);
        expect(JSON.parse(after.slice(1)).solution.path).toBe('Shop.sln');
        expect(fs.readFileSync(filter, 'utf8')).toBe(after);
    });
});

describe('solutionFilterContent', () => {
    it("writes Visual Studio's format: the solution relative to the filter, the projects relative to the solution", () => {
        const sln = path.join(root, 'Contoso.sln');
        const content = solutionFilterContent(sln, [path.join(root, 'src', 'Web', 'Web.csproj')], path.join(root, 'filters', 'Web.slnf'));
        expect(JSON.parse(content)).toEqual({ solution: { path: '../Contoso.sln', projects: ['src\\Web\\Web.csproj'] } });
        expect(content.endsWith('\n')).toBe(true);
    });

    it('writes the projects with backslashes on every system: MSBuild before 18.3 on Windows refuses / (MSB5028, review A1-13)', () => {
        const sln = path.join(root, 'Contoso.sln');
        const content = solutionFilterContent(sln, [path.join(root, 'src', 'Web', 'Web.csproj'), path.join(root, 'Core.csproj')]);
        expect(JSON.parse(content).solution.projects).toEqual(['src\\Web\\Web.csproj', 'Core.csproj']);
        expect(content).toContain('"src\\\\Web\\\\Web.csproj"');
    });

    it('without a filter path (the temporary build filter) keeps the absolute solution path', () => {
        const sln = path.join(root, 'Contoso.sln');
        expect(JSON.parse(solutionFilterContent(sln, [])).solution.path).toBe(sln);
    });
});

describe('isSolutionFilter', () => {
    it('is a .slnf file, any case', () => {
        expect(isSolutionFilter('/r/App.slnf')).toBe(true);
        expect(isSolutionFilter('/r/App.SLNF')).toBe(true);
        expect(isSolutionFilter('/r/App.sln')).toBe(false);
    });
});
