import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { explainSvcutilFailure, generateServiceReference, removeServiceReference, Svcutil } from '../../../../services/serviceReferences/serviceReferenceGenerator';
import { newServiceReference, readServiceReference } from '../../../../services/serviceReferences/connectedService';

const fixtureProject = path.join(__dirname, '../../../../__fixtures__/service-references/CardService');

/** Writes Reference.cs like svcutil and, like svcutil, adds 4.10.* packages to the project */
const fakeSvcutil = (calls: string[][], fail = false): Svcutil => async (args, cwd) => {
    calls.push(args);
    const folder = path.join(cwd, args[1]);
    const params = JSON.parse(fs.readFileSync(path.join(folder, 'dotnet-svcutil.params.json'), 'utf8'));
    const csproj = fs.readdirSync(cwd).find(f => f.endsWith('.csproj'))!;
    fs.writeFileSync(path.join(cwd, csproj), fs.readFileSync(path.join(cwd, csproj), 'utf8').replace('</Project>', '<ItemGroup><PackageReference Include="System.ServiceModel.Duplex" Version="4.10.*" /></ItemGroup></Project>'));
    if (fail) {
        return { code: 1, output: 'Error: cannot load metadata' };
    }
    fs.writeFileSync(path.join(folder, params.options.outputFile ?? 'Reference.cs'), `// ${params.options.targetFramework}\nnew System.ServiceModel.BasicHttpBinding();\n`);
    return { code: 0, output: 'Generating files...' };
};

describe('generateServiceReference', () => {
    let project: string;
    let projectPath: string;
    let added: string[];

    beforeEach(() => {
        project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'svcgen-')));
        fs.cpSync(fixtureProject, project, { recursive: true });
        projectPath = path.join(project, 'CardService.csproj');
        fs.writeFileSync(projectPath, fs.readFileSync(projectPath, 'utf8').replace('net471', 'net10.0'));
        added = [];
    });
    afterEach(() => { fs.rmSync(project, { recursive: true, force: true }); });

    const addPackage = async (_project: string, id: string) => { added.push(id); };

    it('updates a Visual Studio reference for the current framework and keeps its metadata format', async () => {
        const calls: string[][] = [];
        const folder = path.join(project, 'Connected Services', 'CardOperations');
        const before = fs.readFileSync(projectPath, 'utf8');

        const result = await generateServiceReference({
            projectPath, reference: readServiceReference(folder), targetFramework: 'net10.0', svcutil: fakeSvcutil(calls), addPackage,
        });

        expect(result.success).toBe(true);
        expect(calls[0][0]).toBe('--update');
        expect(calls[0][1]).toMatch(/^obj[\\/]shinobi-svcutil-/);
        expect(fs.readFileSync(path.join(folder, 'Reference.cs'), 'utf8')).toContain('// net10.0');
        expect(fs.existsSync(path.join(folder, 'dotnet-svcutil.params.json'))).toBe(false);
        const metadata = JSON.parse(fs.readFileSync(path.join(folder, 'ConnectedService.json'), 'utf8'));
        expect(metadata.ProviderId).toBe('Microsoft.VisualStudio.ConnectedService.Wcf');
        expect(metadata.ExtendedData.targetFramework).toBe('net10.0');
        expect(metadata.ExtendedData.inputs).toEqual(['CardOperations.wsdl']);
        // svcutil's package edits are undone; WCFMetadata was already there
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(before);
        expect(added).toEqual(['System.ServiceModel.Http', 'System.ServiceModel.Primitives']);
        expect(fs.readdirSync(path.join(project, 'obj')).filter(f => f.startsWith('shinobi-svcutil-'))).toEqual([]);
    });

    it('copies the schemas a local WSDL imports next to it, for svcutil and into the reference folder (review A6-2)', async () => {
        const source = fs.mkdtempSync(path.join(os.tmpdir(), 'svcimports-'));
        try {
            fs.writeFileSync(path.join(source, 'Calc.wsdl'), '<wsdl:definitions xmlns:wsdl="w"><xsd:import xmlns:xsd="x" schemaLocation="schemas/CalcTypes.xsd"/></wsdl:definitions>');
            fs.mkdirSync(path.join(source, 'schemas'));
            fs.writeFileSync(path.join(source, 'schemas', 'CalcTypes.xsd'), '<xs:schema xmlns:xs="x"/>');
            const folder = path.join(project, 'Connected Services', 'Calc');
            const seen: string[] = [];
            const svcutil: Svcutil = async (args, cwd) => {
                const temp = path.join(cwd, args[1]);
                seen.push(fs.existsSync(path.join(temp, 'schemas', 'CalcTypes.xsd')) ? 'imports present' : 'imports missing');
                return fakeSvcutil([])(args, cwd);
            };

            const result = await generateServiceReference({
                projectPath, reference: newServiceReference(folder, path.join(source, 'Calc.wsdl'), 'Calc', 'net10.0'), targetFramework: 'net10.0', svcutil, addPackage,
            });

            expect(result.success).toBe(true);
            expect(seen).toEqual(['imports present']);
            expect(fs.existsSync(path.join(folder, 'Calc.wsdl'))).toBe(true);
            expect(fs.existsSync(path.join(folder, 'schemas', 'CalcTypes.xsd'))).toBe(true);
        } finally {
            fs.rmSync(source, { recursive: true, force: true });
        }
    });

    it('adds a new reference from a local WSDL file', async () => {
        const wsdl = path.join(project, 'Connected Services', 'CardOperations', 'CardOperations.wsdl');
        const folder = path.join(project, 'Connected Services', 'Cards');
        fs.writeFileSync(projectPath, fs.readFileSync(projectPath, 'utf8').replace(/\s*<ItemGroup>\s*<WCFMetadata[^>]*>\s*<\/ItemGroup>/, ''));

        const result = await generateServiceReference({
            projectPath, reference: newServiceReference(folder, wsdl, 'Cards', 'net10.0'), targetFramework: 'net10.0', svcutil: fakeSvcutil([]), addPackage,
        });

        expect(result.success).toBe(true);
        expect(fs.readdirSync(folder).sort()).toEqual(['CardOperations.wsdl', 'ConnectedService.json', 'Reference.cs']);
        expect(JSON.parse(fs.readFileSync(path.join(folder, 'ConnectedService.json'), 'utf8')).ExtendedData.inputs).toEqual(['CardOperations.wsdl']);
        expect(fs.readFileSync(projectPath, 'utf8')).toContain('<WCFMetadata Include="Connected Services" />');
    });

    it('keeps an edit made to the project file while svcutil ran, and still undoes svcutil\'s own (review A6-3)', async () => {
        const folder = path.join(project, 'Connected Services', 'CardOperations');
        const before = fs.readFileSync(projectPath, 'utf8');
        const svcutil: Svcutil = async (args, cwd) => {
            const result = await fakeSvcutil([])(args, cwd);
            // The user saves a change in the editor while svcutil runs
            fs.writeFileSync(projectPath, fs.readFileSync(projectPath, 'utf8').replace('</Project>', '<PropertyGroup><MyOwnSetting>1</MyOwnSetting></PropertyGroup></Project>'));
            return result;
        };

        const result = await generateServiceReference({ projectPath, reference: readServiceReference(folder), targetFramework: 'net10.0', svcutil, addPackage });

        expect(result.success).toBe(true);
        const after = fs.readFileSync(projectPath, 'utf8');
        expect(after).toContain('<MyOwnSetting>1</MyOwnSetting>');
        expect(after).not.toContain('System.ServiceModel.Duplex');
        expect(after.replace('<PropertyGroup><MyOwnSetting>1</MyOwnSetting></PropertyGroup>', '')).toBe(before);
    });

    it('a failing run leaves the reference and the project file as they were', async () => {
        const folder = path.join(project, 'Connected Services', 'CardOperations');
        fs.writeFileSync(path.join(folder, 'Reference.cs'), '// old');
        const before = fs.readFileSync(projectPath, 'utf8');

        const result = await generateServiceReference({
            projectPath, reference: readServiceReference(folder), targetFramework: 'net10.0', svcutil: fakeSvcutil([], true), addPackage,
        });

        expect(result).toEqual({ success: false, output: 'Error: cannot load metadata' });
        expect(fs.readFileSync(path.join(folder, 'Reference.cs'), 'utf8')).toBe('// old');
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(before);
        expect(added).toEqual([]);
    });

    describe('with the options of Configure Service Reference', () => {
        const folder = () => path.join(project, 'Connected Services', 'CardOperations');
        const configure = (change: Record<string, unknown>) => {
            const ref = readServiceReference(folder());
            return { ...ref, options: { ...ref.options, ...change } as typeof ref.options };
        };
        const run = (reference: ReturnType<typeof configure>, calls: string[][] = [], fail = false) => generateServiceReference({
            projectPath, reference, targetFramework: 'net10.0', svcutil: fakeSvcutil(calls, fail), addPackage,
        });
        const outside = () => {
            const dir = path.join(project, '..', `${path.basename(project)}-wsdl`);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, 'Cards2.wsdl'), '<definitions><types><xs:schema><xs:import schemaLocation="Types.xsd" /></xs:schema></types></definitions>');
            fs.writeFileSync(path.join(dir, 'Types.xsd'), '<schema />');
            return dir;
        };

        it('passes every option to svcutil (with the project\'s framework) and stores them', async () => {
            const options = { sync: true, internalTypeAccess: true, collectionTypes: ['System.Collections.Generic.List`1', 'System.Collections.Hashtable'], futureKey: 'kept' };
            let passed: Record<string, unknown> = {};
            const svcutil: Svcutil = async (args, cwd) => {
                passed = JSON.parse(fs.readFileSync(path.join(cwd, args[1], 'dotnet-svcutil.params.json'), 'utf8')).options;
                return fakeSvcutil([])(args, cwd);
            };
            const result = await generateServiceReference({ projectPath, reference: configure(options), targetFramework: 'net10.0', svcutil, addPackage });
            expect(result.success).toBe(true);
            expect(passed).toMatchObject({ ...options, targetFramework: 'net10.0', messageContract: true });
            expect(JSON.parse(fs.readFileSync(path.join(folder(), 'ConnectedService.json'), 'utf8')).ExtendedData).toMatchObject({ ...options, targetFramework: 'net10.0' });
        });

        it('a WSDL elsewhere is copied in with the schemas it imports and stored by its name; the old WSDL stays', async () => {
            const dir = outside();
            const result = await run(configure({ inputs: [path.join(dir, 'Cards2.wsdl')] }));
            expect(result.success).toBe(true);
            expect(JSON.parse(fs.readFileSync(path.join(folder(), 'ConnectedService.json'), 'utf8')).ExtendedData.inputs).toEqual(['Cards2.wsdl']);
            expect(['Cards2.wsdl', 'Types.xsd', 'CardOperations.wsdl'].every(f => fs.existsSync(path.join(folder(), f)))).toBe(true);
            fs.rmSync(dir, { recursive: true });
        });

        it('with further inputs, svcutil gets the schemas a WSDL imports as inputs too (it follows imports only for a single input); they are not stored', async () => {
            const dir = outside();
            fs.writeFileSync(path.join(folder(), 'Extra.xsd'), '<schema />');
            let passed: string[] = [];
            const svcutil: Svcutil = async (args, cwd) => {
                passed = JSON.parse(fs.readFileSync(path.join(cwd, args[1], 'dotnet-svcutil.params.json'), 'utf8')).options.inputs;
                return fakeSvcutil([])(args, cwd);
            };
            const result = await generateServiceReference({
                projectPath, reference: configure({ inputs: [path.join(dir, 'Cards2.wsdl'), 'Extra.xsd'] }), targetFramework: 'net10.0', svcutil, addPackage,
            });
            expect(result.success).toBe(true);
            expect(passed).toEqual(['Cards2.wsdl', 'Extra.xsd', 'Types.xsd']);
            expect(JSON.parse(fs.readFileSync(path.join(folder(), 'ConnectedService.json'), 'utf8')).ExtendedData.inputs).toEqual(['Cards2.wsdl', 'Extra.xsd']);
            fs.rmSync(dir, { recursive: true });
        });

        it('a single WSDL: svcutil follows its imports itself, the inputs stay as they are', async () => {
            const dir = outside();
            let passed: string[] = [];
            const svcutil: Svcutil = async (args, cwd) => {
                passed = JSON.parse(fs.readFileSync(path.join(cwd, args[1], 'dotnet-svcutil.params.json'), 'utf8')).options.inputs;
                return fakeSvcutil([])(args, cwd);
            };
            await generateServiceReference({ projectPath, reference: configure({ inputs: [path.join(dir, 'Cards2.wsdl')] }), targetFramework: 'net10.0', svcutil, addPackage });
            expect(passed).toEqual(['Cards2.wsdl']);
            fs.rmSync(dir, { recursive: true });
        });

        it('a WSDL in a subfolder of the reference stays where it is, by its relative path', async () => {
            fs.mkdirSync(path.join(folder(), 'wsdl'));
            fs.copyFileSync(path.join(folder(), 'CardOperations.wsdl'), path.join(folder(), 'wsdl', 'V2.wsdl'));
            const result = await run(configure({ inputs: [path.join('wsdl', 'V2.wsdl')] }));
            expect(result.success).toBe(true);
            expect(JSON.parse(fs.readFileSync(path.join(folder(), 'ConnectedService.json'), 'utf8')).ExtendedData.inputs).toEqual(['wsdl/V2.wsdl']);
            expect(fs.existsSync(path.join(folder(), 'V2.wsdl'))).toBe(false);
        });

        it('failing: the reference folder, its metadata and the project file stay as they were, the new WSDL is not copied', async () => {
            const dir = outside();
            fs.writeFileSync(path.join(folder(), 'Reference.cs'), '// old');
            const json = fs.readFileSync(path.join(folder(), 'ConnectedService.json'), 'utf8');
            const csproj = fs.readFileSync(projectPath, 'utf8');
            const listing = fs.readdirSync(folder()).sort();
            const result = await run(configure({ inputs: [path.join(dir, 'Cards2.wsdl')], sync: true }), [], true);
            expect(result.success).toBe(false);
            expect(fs.readFileSync(path.join(folder(), 'ConnectedService.json'), 'utf8')).toBe(json);
            expect(fs.readFileSync(path.join(folder(), 'Reference.cs'), 'utf8')).toBe('// old');
            expect(fs.readFileSync(projectPath, 'utf8')).toBe(csproj);
            expect(fs.readdirSync(folder()).sort()).toEqual(listing);
            fs.rmSync(dir, { recursive: true });
        });

        it('a reference made with the dotnet-svcutil command keeps its params file and format', async () => {
            fs.rmSync(path.join(folder(), 'ConnectedService.json'));
            const params = { providerId: 'Microsoft.Tools.ServiceModel.Svcutil', version: '8.0.0', options: { inputs: ['CardOperations.wsdl'], namespaceMappings: ['*, Cards'], outputFile: 'Reference.cs', targetFramework: 'net8.0' } };
            fs.writeFileSync(path.join(folder(), 'dotnet-svcutil.params.json'), JSON.stringify(params, null, 2) + '\n');
            const result = await run(configure({ sync: true }));
            expect(result.success).toBe(true);
            expect(fs.existsSync(path.join(folder(), 'ConnectedService.json'))).toBe(false);
            const written = JSON.parse(fs.readFileSync(path.join(folder(), 'dotnet-svcutil.params.json'), 'utf8'));
            expect(Object.keys(written)).toEqual(['providerId', 'version', 'options']);
            expect(written.options).toEqual({ ...params.options, sync: true, targetFramework: 'net10.0' });
        });
    });
});

describe('explainSvcutilFailure', () => {
    it('points at .NET Framework assembly references, which svcutil cannot read', () => {
        expect(explainSvcutilFailure("Error: The project reference specification 'System.ServiceModel' does not have a file path."))
            .toContain('<Reference Include="System.ServiceModel" />');
        expect(explainSvcutilFailure('Error: cannot load metadata')).toBe('Error: cannot load metadata');
    });

    it('a collection type outside the core library (dotnet-svcutil 8.0.0 cannot load it): names the types that work', () => {
        const output = "Error: No type could be loaded for the value 'System.Collections.ObjectModel.ObservableCollection`1' passed to the --collectionType option. "
            + 'Ensure that the assembly this type belongs to is specified via the --reference option.';
        const explained = explainSvcutilFailure(output);
        expect(explained.startsWith(output)).toBe(true);
        expect(explained).toMatch(/System\.Collections\.ObjectModel\.ObservableCollection`1 is not in the core library/);
        expect(explained).toMatch(/System\.Array, System\.Collections\.Generic\.List`1, System\.Collections\.ObjectModel\.Collection`1/);
        expect(explained).toMatch(/System\.Collections\.Generic\.Dictionary`2 and System\.Collections\.Hashtable/);
        expect(explained).toMatch(/Configure Service Reference/);
    });
});

describe('removeServiceReference', () => {
    it('deletes the folder, and Connected Services with WCFMetadata when it was the last one', async () => {
        const project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'svcrm-')));
        fs.cpSync(fixtureProject, project, { recursive: true });
        const projectPath = path.join(project, 'CardService.csproj');

        await removeServiceReference(projectPath, path.join(project, 'Connected Services', 'CardOperations'));

        expect(fs.existsSync(path.join(project, 'Connected Services'))).toBe(false);
        expect(fs.readFileSync(projectPath, 'utf8')).not.toContain('WCFMetadata');
        fs.rmSync(project, { recursive: true });
    });

    // Windows: while another process (a file watcher) has the deleted folder open, its deletion is pending and the parent still lists it
    it('the last one also when Windows still lists its deleted folder', async () => {
        const project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'svcrm-')));
        fs.cpSync(fixtureProject, project, { recursive: true });
        const projectPath = path.join(project, 'CardService.csproj');
        const connectedServices = path.join(project, 'Connected Services');
        const reference = path.join(connectedServices, 'CardOperations');
        // the reference folder's deletion stays pending: it is still listed; the rest is deleted for real
        const removed: string[] = [];
        await removeServiceReference(projectPath, reference, async (target, options) => {
            removed.push(target);
            if (target !== reference) {
                await fs.promises.rm(target, options);
            }
        });

        expect(removed).toEqual([reference, connectedServices]);
        expect(fs.readFileSync(projectPath, 'utf8')).not.toContain('WCFMetadata');
        expect(fs.existsSync(connectedServices)).toBe(false);
        fs.rmSync(project, { recursive: true });
    });

    it('keeps Connected Services and WCFMetadata while another reference is there', async () => {
        const project = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'svcrm-')));
        fs.cpSync(fixtureProject, project, { recursive: true });
        const projectPath = path.join(project, 'CardService.csproj');
        fs.mkdirSync(path.join(project, 'Connected Services', 'Other'));

        await removeServiceReference(projectPath, path.join(project, 'Connected Services', 'CardOperations'));

        expect(fs.existsSync(path.join(project, 'Connected Services', 'CardOperations'))).toBe(false);
        expect(fs.existsSync(path.join(project, 'Connected Services', 'Other'))).toBe(true);
        expect(fs.readFileSync(projectPath, 'utf8')).toContain('WCFMetadata');
        fs.rmSync(project, { recursive: true });
    });
});
