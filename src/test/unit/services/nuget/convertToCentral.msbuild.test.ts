import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { analyzeConversion, planConversion, VersionStrategy } from '../../../../services/nuget/convertToCentral';
import { collectConversionInput, writeConversion } from '../../../../services/nuget/convertToCentralFiles';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';

/** The conversion checked against real MSBuild: what each project uses afterwards, not just the text written (no restore, no network) */
const withDotnet = spawnSync('dotnet', ['--version']).status === 0 ? test : test.skip;
const TIMEOUT = 150000;
const fixture = path.resolve(__dirname, '../../../../__fixtures__/central-packages/convert');
const NAMES = ['App', 'Floating', 'Lib', 'Multi'];

describe('Convert to Central Package Management against real MSBuild', () => {
    let root: string;
    const csproj = (name: string) => path.join(root, name, `${name}.csproj`);

    beforeEach(() => {
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cpm-convert-')));
        fs.cpSync(fixture, root, { recursive: true });
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

    /** Per project: centrally managed or not, and `id version (source)` of each package (a new service: no cache) */
    const evaluate = async () => {
        const service = new ProjectItemsService();
        const result: Record<string, { cpm: boolean; packages: string[] }> = {};
        for (const name of NAMES) {
            const packages = await service.evaluatePackages(csproj(name));
            result[name] = { cpm: !!packages?.centrallyManaged, packages: (packages?.references ?? []).map(reference => `${reference.id} ${reference.version} (${reference.source})`) };
        }
        return result;
    };
    const convert = async (strategy: VersionStrategy) => {
        const analysis = analyzeConversion(collectConversionInput(path.join(root, 'Convert.slnx'), NAMES.map(csproj)));
        expect(analysis.refusal).toBeUndefined();
        expect(analysis.conflicts).toEqual([{ id: 'Newtonsoft.Json', versions: ['13.0.1', '13.0.3'] }]);
        await writeConversion(planConversion(analysis, strategy));
    };

    withDotnet('override: every project keeps exactly the versions it had', async () => {
        const before = await evaluate();
        expect(before.Lib.packages).toEqual(['Newtonsoft.Json 13.0.1 (project)', 'Serilog 3.1.1 (project)']);
        await convert('override');
        const after = await evaluate();
        expect(after.App).toEqual({ cpm: true, packages: ['Newtonsoft.Json 13.0.3 (central)', 'Serilog 3.1.1 (central)'] });
        expect(after.Lib).toEqual({ cpm: true, packages: ['Newtonsoft.Json 13.0.1 (override)', 'Serilog 3.1.1 (central)'] });
        // The first framework (net8.0) is evaluated: its own version stays, as VersionOverride
        expect(after.Multi).toEqual({ cpm: true, packages: ['Microsoft.Extensions.Logging.Abstractions 8.0.0 (override)', 'Newtonsoft.Json 13.0.3 (central)'] });
        expect(after.Floating).toEqual({ cpm: false, packages: before.Floating.packages });
        for (const name of NAMES) {
            expect(after[name].packages.map(entry => entry.replace(/ \(\w+\)$/, ''))).toEqual(before[name].packages.map(entry => entry.replace(/ \(\w+\)$/, '')));
        }
    }, TIMEOUT);

    withDotnet('highest: the lower version is raised, the per-framework one stays', async () => {
        await convert('highest');
        const after = await evaluate();
        expect(after.Lib).toEqual({ cpm: true, packages: ['Newtonsoft.Json 13.0.3 (central)', 'Serilog 3.1.1 (central)'] });
        expect(after.Multi.packages).toContain('Microsoft.Extensions.Logging.Abstractions 8.0.0 (override)');
    }, TIMEOUT);
});
