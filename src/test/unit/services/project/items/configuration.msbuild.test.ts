import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ProjectBuild, ProjectItemsService } from '../../../../../services/project/items/projectItemsService';

/** Real MSBuild on src/__fixtures__/tree-configuration: items and packages conditional on $(Configuration) and $(Platform) */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 150000;
const fixture = path.resolve(__dirname, '../../../../../__fixtures__/tree-configuration');

describe('the tree in the active configuration, from real MSBuild', () => {
    let root: string;
    let projectPath: string;
    const at = (file: string) => path.join(path.dirname(projectPath), file);

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tree-configuration-')));
        fs.cpSync(fixture, root, { recursive: true, filter: source => !/[\\/](bin|obj)$/.test(source) });
        projectPath = path.join(root, 'ConfigApp', 'ConfigApp.csproj');
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    withDotnet('Debug and Release give different items and packages; switching back runs no MSBuild', async () => {
        let build: ProjectBuild = { configuration: 'Debug', platform: 'Any CPU' };
        const service = new ProjectItemsService();
        service.useBuild(() => build);
        const runs: string[] = [];
        service.onDidEvaluate(() => runs.push(build.configuration));

        const debug = await service.evaluate(projectPath);
        expect(debug?.isIncluded(at('Program.cs'))).toBe(true);
        expect(debug?.isIncluded(at('DebugOnly.cs'))).toBe(true);
        expect(debug?.isIncluded(at('appsettings.Release.json'))).toBe(false);
        expect(service.packages(projectPath)?.references.map(reference => reference.id)).toEqual(['Microsoft.Extensions.Logging.Debug']);

        build = { configuration: 'Release', platform: 'Any CPU' };
        const release = await service.evaluate(projectPath);
        expect(release?.isIncluded(at('Program.cs'))).toBe(true);
        expect(release?.isIncluded(at('DebugOnly.cs'))).toBe(false);
        expect(release?.isIncluded(at('appsettings.Release.json'))).toBe(true);
        expect(service.packages(projectPath)?.references).toEqual([]);

        build = { configuration: 'Debug', platform: 'Any CPU' };
        expect(service.get(projectPath)).toBe(debug);
        expect(await service.evaluate(projectPath)).toBe(debug);
        expect(runs).toEqual(['Debug', 'Release']);
    }, TIMEOUT);

    withDotnet('the platform reaches MSBuild (x64), Any CPU is MSBuild default', async () => {
        let build: ProjectBuild = { configuration: 'Debug', platform: 'Any CPU' };
        const service = new ProjectItemsService();
        service.useBuild(() => build);
        expect((await service.evaluate(projectPath))?.isIncluded(at('x64.txt'))).toBe(false);
        build = { configuration: 'Debug', platform: 'x64' };
        expect((await service.evaluate(projectPath))?.isIncluded(at('x64.txt'))).toBe(true);
    }, TIMEOUT);
});
