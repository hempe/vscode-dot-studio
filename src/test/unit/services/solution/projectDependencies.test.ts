import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dependenciesToLoad, projectReferencesOf, projectsNeedingUnloaded, solutionReferencesOf } from '../../../../services/solution/projectDependencies';

const p = (name: string) => path.resolve(`/r/${name}/${name}.csproj`);
// Web → Core → Data; Core → Shared; Data → Core (a cycle)
const refs: Record<string, string[]> = {
    [p('Web')]: [p('Core')], [p('Core')]: [p('Data'), p('Shared')], [p('Data')]: [p('Core')], [p('Shared')]: [],
};
const referencesOf = async (project: string) => refs[project] ?? [];

describe('dependenciesToLoad', () => {
    const unloaded = new Set([p('Core'), p('Data'), p('Shared')]);

    it('direct: the unloaded projects the selected ones reference', async () => {
        expect(await dependenciesToLoad([p('Web')], 'direct', referencesOf, unloaded)).toEqual([p('Core')]);
    });

    it('entire tree: all unloaded projects reachable, a cycle once', async () => {
        expect((await dependenciesToLoad([p('Web')], 'tree', referencesOf, unloaded)).sort()).toEqual([p('Core'), p('Data'), p('Shared')].sort());
    });

    it('nothing when every dependency is loaded', async () => {
        expect(await dependenciesToLoad([p('Web')], 'tree', referencesOf, new Set())).toEqual([]);
    });
});

describe('projectReferencesOf', () => {
    it('reads ProjectReference includes as absolute paths', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projdeps-'));
        try {
            fs.mkdirSync(path.join(dir, 'Web'));
            const web = path.join(dir, 'Web', 'Web.csproj');
            fs.writeFileSync(web, '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" /><PackageReference Include="X" Version="1" /></ItemGroup></Project>');
            expect(await projectReferencesOf(web)).toEqual([path.join(dir, 'Core', 'Core.csproj')]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('on Windows, where paths are compared without case', () => {
    const platform = process.platform;
    beforeEach(() => { Object.defineProperty(process, 'platform', { value: 'win32' }); });
    afterEach(() => { Object.defineProperty(process, 'platform', { value: platform }); });
    const lower = (name: string) => p(name).toLowerCase();

    it('dependenciesToLoad finds an unloaded project referenced in another case, spelled as the solution has it', async () => {
        const refsInOtherCase = async (project: string) => project === p('Web') ? [lower('Core')] : [];
        expect(await dependenciesToLoad([p('Web')], 'direct', refsInOtherCase, new Set([p('Core')]))).toEqual([p('Core')]);
    });

    it('projectsNeedingUnloaded sees a reference in another case', () => {
        expect([...projectsNeedingUnloaded(new Map([[p('Web'), [lower('Core')]]]), new Set([p('Core')]))]).toEqual([p('Web')]);
    });

    it('solutionReferencesOf finds the solution\'s project in another case', async () => {
        const known = new Map([[p('Web'), { projectReferences: [p('Core')] }]]);
        expect(await solutionReferencesOf(known)(lower('Web'))).toEqual([p('Core')]);
    });
});
