vi.mock('vscode', () => ({}), { virtual: true });
const active = { solution: undefined as unknown };
const unloaded = new Set<string>();
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => active.solution } }));
vi.mock('../../../../services/solution/unloadedProjects', () => ({ UnloadedProjects: { isUnloaded: (_: string, project: string) => unloaded.has(project) } }));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as path from 'path';
import { activeSolutionFiles } from '../../../../services/diagnostics/solutionFiles';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { parseMsbuildItems } from '../../../../services/project/items/projectItems';

/** #70: the files a build path cut to its file name is looked up in are those MSBuild lists for the solution's loaded projects */
describe('activeSolutionFiles', () => {
    const root = path.resolve('/repo');
    const core = path.join(root, 'Shop.Core', 'Shop.Core.csproj');
    const web = path.join(root, 'Shop.Web', 'Shop.Web.csproj');
    const old = path.join(root, 'Old', 'Old.csproj');
    const order = path.join(root, 'Shop.Core', 'Orders', 'Order.cs');
    const shared = path.join(root, 'Shared', 'Money.cs');
    const items = (dir: string, compile: { Identity: string; FullPath: string; Link?: string }[]) =>
        parseMsbuildItems(JSON.stringify({ Items: { Compile: compile } }), dir);
    const solution = (...projects: string[]) => ({ solutionPath: path.join(root, 'Shop.slnx'), projects: new Map(projects.map(p => [p, {}])) });

    beforeEach(() => {
        unloaded.clear();
        active.solution = solution(core, web);
        const lists = new Map([
            [core, items(path.dirname(core), [{ Identity: 'Orders\\Order.cs', FullPath: order }, { Identity: '..\\Shared\\Money.cs', FullPath: shared, Link: 'Money.cs' }])],
            [web, items(path.dirname(web), [{ Identity: 'Program.cs', FullPath: path.join(root, 'Shop.Web', 'Program.cs') }])],
        ]);
        vi.spyOn(ProjectItemsService.instance, 'get').mockImplementation(project => lists.get(project));
        vi.spyOn(ProjectItemsService.instance, 'version').mockImplementation(project => lists.has(project) ? 1 : 0);
    });
    afterEach(() => vi.restoreAllMocks());

    it('lists the files of each project, a linked file at its own path', () => {
        const files = activeSolutionFiles();
        expect(files?.filesNamed('Order.cs')).toEqual([order]);
        expect(files?.filesNamed('Money.cs', core)).toEqual([shared]);
        expect(files?.filesNamed('Order.cs', web)).toEqual([]);
    });

    it('a project MSBuild has not listed: no solution-wide match; an unloaded one is left out, it is not built', () => {
        active.solution = solution(core, web, old);
        expect(activeSolutionFiles()?.filesNamed('Order.cs')).toEqual([]);
        unloaded.add(old);
        expect(activeSolutionFiles()?.filesNamed('Order.cs')).toEqual([order]);
    });

    it('no solution: none', () => {
        active.solution = undefined;
        expect(activeSolutionFiles()).toBeUndefined();
    });
});
