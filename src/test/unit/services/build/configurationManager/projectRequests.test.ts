import { applyConfigurationRequest } from '../../../../../services/build/configurationManager/projectRequests';
import { ConfigurationModel, resolveMapping } from '../../../../../services/build/configurationManager/model';
import { readSlnModel, renderSlnModel } from '../../../../../services/build/configurationManager/slnConfigurations';
import { readSlnxModel, renderSlnxModel } from '../../../../../services/build/configurationManager/slnxConfigurations';

const APP = 'src/App/App.csproj';
const LIB = 'src/Lib/Lib.csproj';
const projects = [APP, LIB];
const csproj = (extra = '') => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n${extra}  </PropertyGroup>\n</Project>\n`;
const debugGroup = `  <PropertyGroup Condition="'$(Configuration)|$(Platform)'=='Debug|AnyCPU'">\n    <DefineConstants>TRACE</DefineConstants>\n  </PropertyGroup>\n`;
const files = () => ({ [APP]: csproj().replace('</Project>', `${debugGroup}</Project>`), [LIB]: csproj() });

/** The solution the user had: Any CPU, and x64 created as a copy of it (every project on Any CPU) */
const copiedX64 = (): ConfigurationModel => {
    const any = { platform: 'Any CPU', build: true };
    const mappings: ConfigurationModel['mappings'] = {};
    for (const project of projects) {
        mappings[project] = { 'Debug|x64': { configuration: 'Debug', ...any }, 'Release|x64': { configuration: 'Release', ...any } };
    }
    return { configurations: ['Debug', 'Release'], platforms: ['Any CPU', 'x64'], mappings };
};
const anyOnly = (): ConfigurationModel => ({ configurations: ['Debug', 'Release'], platforms: ['Any CPU'], mappings: {} });

describe('a project\'s <New...> platform', () => {
    it('writes the project file (with the copied groups) and creates the solution platform with this project on it, the others as copied', () => {
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), {
            type: 'addProjectPlatform', project: APP, name: 'x64', copyFrom: 'Any CPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU',
        }, projects, files());
        expect(Object.keys(projectTexts)).toEqual([APP]);
        expect(projectTexts[APP]).toContain('<Platforms>AnyCPU;x64</Platforms>');
        expect(projectTexts[APP]).toContain(`Condition="'$(Configuration)|$(Platform)'=='Debug|x64'"`);
        expect(model.platforms).toEqual(['Any CPU', 'x64']);
        for (const configuration of ['Debug', 'Release']) {
            expect(resolveMapping(model, APP, configuration, 'x64')).toEqual({ configuration, platform: 'x64', build: true });
            expect(resolveMapping(model, LIB, configuration, 'x64')).toEqual({ configuration, platform: 'Any CPU', build: true });
            expect(resolveMapping(model, APP, configuration, 'Any CPU')).toEqual({ configuration, platform: 'Any CPU', build: true });
        }
    });

    it('maps the project to it in a solution platform of that name that exists already', () => {
        const { model } = applyConfigurationRequest(copiedX64(), {
            type: 'addProjectPlatform', project: APP, name: 'x64', copyFrom: 'Any CPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'x64',
        }, projects, files());
        expect(model.platforms).toEqual(['Any CPU', 'x64']);
        expect(resolveMapping(model, APP, 'Release', 'x64')).toEqual({ configuration: 'Release', platform: 'x64', build: true });
        expect(resolveMapping(model, LIB, 'Release', 'x64').platform).toBe('Any CPU');
    });

    it('without "Create new solution platforms" only picks it for the pair shown', () => {
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), {
            type: 'addProjectPlatform', project: LIB, name: 'x86', createSolutionPlatforms: false, configuration: 'Debug', platform: 'Any CPU',
        }, projects, files());
        expect(projectTexts[LIB]).toContain('<Platforms>AnyCPU;x86</Platforms>');
        expect(model.platforms).toEqual(['Any CPU']);
        expect(resolveMapping(model, LIB, 'Debug', 'Any CPU').platform).toBe('x86');
        expect(resolveMapping(model, LIB, 'Release', 'Any CPU').platform).toBe('Any CPU');
    });

    it('refuses a platform the project has, writing nothing', () => {
        expect(() => applyConfigurationRequest(anyOnly(), {
            type: 'addProjectPlatform', project: APP, name: 'AnyCPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU',
        }, projects, files())).toThrow('already');
    });
});

describe('a project\'s <New...> configuration', () => {
    it('writes <Configurations> and creates the solution configuration', () => {
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), {
            type: 'addProjectConfiguration', project: APP, name: 'Staging', copyFrom: 'Debug', createSolutionConfigurations: true, configuration: 'Debug', platform: 'Any CPU',
        }, projects, files());
        expect(projectTexts[APP]).toContain('<Configurations>Debug;Release;Staging</Configurations>');
        expect(projectTexts[APP]).toContain(`=='Staging|AnyCPU'`);
        expect(model.configurations).toEqual(['Debug', 'Release', 'Staging']);
        expect(resolveMapping(model, APP, 'Staging', 'Any CPU').configuration).toBe('Staging');
        // Lib has no Staging: it builds in what the copied solution configuration (Debug) gave it
        expect(resolveMapping(model, LIB, 'Staging', 'Any CPU').configuration).toBe('Debug');
    });
});

describe('a project\'s <Edit...>', () => {
    const withX64 = () => applyConfigurationRequest(anyOnly(), {
        type: 'addProjectPlatform', project: APP, name: 'x64', copyFrom: 'Any CPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU',
    }, projects, files());

    it('renames a platform in the project file and in every mapping to it', () => {
        const first = withX64();
        const { model, projectTexts } = applyConfigurationRequest(first.model, { type: 'renameProjectPlatform', project: APP, from: 'x64', to: 'ARM64' },
            projects, { ...files(), ...first.projectTexts });
        expect(projectTexts[APP]).toContain('<Platforms>AnyCPU;ARM64</Platforms>');
        expect(projectTexts[APP]).toContain(`=='Debug|ARM64'`);
        // The solution platform keeps its name; the project builds in its renamed one
        expect(model.platforms).toEqual(['Any CPU', 'x64']);
        expect(resolveMapping(model, APP, 'Debug', 'x64').platform).toBe('ARM64');
        expect(resolveMapping(model, APP, 'Debug', 'Any CPU').platform).toBe('Any CPU');
    });

    it('removes a platform: the project file drops it and its mappings fall back to one it has', () => {
        const first = withX64();
        const { model, projectTexts } = applyConfigurationRequest(first.model, { type: 'removeProjectPlatform', project: APP, name: 'x64' },
            projects, { ...files(), ...first.projectTexts });
        expect(projectTexts[APP]).toContain('<Platforms>AnyCPU</Platforms>');
        expect(projectTexts[APP]).not.toContain('x64');
        expect(resolveMapping(model, APP, 'Debug', 'x64')).toEqual({ configuration: 'Debug', platform: 'Any CPU', build: true });
    });

    it('renames a configuration; implicit mappings to it become explicit', () => {
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), { type: 'renameProjectConfiguration', project: APP, from: 'Release', to: 'Prod' }, projects, files());
        expect(projectTexts[APP]).toContain('<Configurations>Debug;Prod</Configurations>');
        expect(resolveMapping(model, APP, 'Release', 'Any CPU').configuration).toBe('Prod');
        expect(resolveMapping(model, LIB, 'Release', 'Any CPU').configuration).toBe('Release');
    });

    it('refuses to remove the project\'s last configuration', () => {
        const one = applyConfigurationRequest(anyOnly(), { type: 'removeProjectConfiguration', project: LIB, name: 'Release' }, projects, files());
        expect(resolveMapping(one.model, LIB, 'Release', 'Any CPU').configuration).toBe('Debug');
        expect(() => applyConfigurationRequest(one.model, { type: 'removeProjectConfiguration', project: LIB, name: 'Debug' }, projects, { ...files(), ...one.projectTexts }))
            .toThrow('last');
    });
});

describe('the solution\'s Add platform with "Create new project platforms"', () => {
    it('adds the platform to each project that has the copied one, and maps them to it', () => {
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), { type: 'addPlatform', name: 'x64', copyFrom: 'Any CPU', createProjectPlatforms: true }, projects, files());
        expect(projectTexts[APP]).toContain('<Platforms>AnyCPU;x64</Platforms>');
        expect(projectTexts[APP]).toContain(`=='Debug|x64'`);
        expect(projectTexts[LIB]).toContain('<Platforms>AnyCPU;x64</Platforms>');
        expect(resolveMapping(model, APP, 'Debug', 'x64').platform).toBe('x64');
        expect(resolveMapping(model, LIB, 'Release', 'x64').platform).toBe('x64');
    });

    it('leaves a project without the copied platform as copied; a project that has the new one is mapped to it without a write', () => {
        const mapped = applyConfigurationRequest(anyOnly(), { type: 'addProjectPlatform', project: LIB, name: 'x86', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU' },
            projects, files());
        const add = (appText: string) => applyConfigurationRequest(mapped.model, { type: 'addPlatform', name: 'ARM64', copyFrom: 'x86', createProjectPlatforms: true },
            projects, { ...files(), [APP]: appText, ...mapped.projectTexts });

        const lacking = add(csproj());
        expect(Object.keys(lacking.projectTexts)).toEqual([LIB]);
        expect(lacking.projectTexts[LIB]).toContain('<Platforms>AnyCPU;x86;ARM64</Platforms>');
        expect(resolveMapping(lacking.model, APP, 'Debug', 'ARM64').platform).toBe('Any CPU');
        expect(resolveMapping(lacking.model, LIB, 'Debug', 'ARM64').platform).toBe('ARM64');

        const having = add(csproj('    <Platforms>AnyCPU;ARM64</Platforms>\n'));
        expect(Object.keys(having.projectTexts)).toEqual([LIB]);
        expect(resolveMapping(having.model, APP, 'Release', 'ARM64').platform).toBe('ARM64');
    });

    it('without the checkbox writes no project file', () => {
        const { projectTexts } = applyConfigurationRequest(anyOnly(), { type: 'addPlatform', name: 'x64', copyFrom: 'Any CPU' }, projects, files());
        expect(projectTexts).toEqual({});
    });

    it('skips a project whose <Platforms> is under a condition (as copied, its file unchanged) instead of refusing the whole platform', () => {
        const conditioned = csproj().replace('</Project>', `  <PropertyGroup Condition="'$(OS)'=='Windows_NT'">\n    <Platforms>AnyCPU;x86</Platforms>\n  </PropertyGroup>\n</Project>`);
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), { type: 'addPlatform', name: 'x64', copyFrom: 'Any CPU', createProjectPlatforms: true },
            projects, { ...files(), [LIB]: conditioned });
        expect(model.platforms).toEqual(['Any CPU', 'x64']);
        expect(Object.keys(projectTexts)).toEqual([APP]);
        expect(resolveMapping(model, APP, 'Debug', 'x64').platform).toBe('x64');
        expect(resolveMapping(model, LIB, 'Debug', 'x64').platform).toBe('Any CPU');
    });

    it('still refuses a name no project file can take, writing nothing', () => {
        expect(() => applyConfigurationRequest(anyOnly(), { type: 'addConfiguration', name: 'A;B', copyFrom: 'Debug', createProjectConfigurations: true }, projects, files()))
            .toThrow(/invalid name/);
    });

    it('adds a configuration to the projects with "Create new project configurations"', () => {
        const { model, projectTexts } = applyConfigurationRequest(anyOnly(), { type: 'addConfiguration', name: 'Staging', copyFrom: 'Debug', createProjectConfigurations: true }, projects, files());
        expect(projectTexts[APP]).toContain('<Configurations>Debug;Release;Staging</Configurations>');
        expect(projectTexts[LIB]).toContain('<Configurations>Debug;Release;Staging</Configurations>');
        expect(resolveMapping(model, LIB, 'Staging', 'Any CPU').configuration).toBe('Staging');
    });
});

describe('the mappings in the solution file', () => {
    const refs = [{ path: APP, guid: '{11111111-1111-1111-1111-111111111111}' }, { path: LIB, guid: '{22222222-2222-2222-2222-222222222222}' }];
    const request = { type: 'addProjectPlatform', project: APP, name: 'x64', copyFrom: 'Any CPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU' } as const;

    it('.sln: the solution platform and the project lines', () => {
        const sln = [
            'Microsoft Visual Studio Solution File, Format Version 12.00',
            'Global',
            '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution',
            '\t\tDebug|Any CPU = Debug|Any CPU',
            '\t\tRelease|Any CPU = Release|Any CPU',
            '\tEndGlobalSection',
            'EndGlobal',
            '',
        ].join('\r\n');
        const { model } = applyConfigurationRequest(readSlnModel(sln, refs), request, projects, files());
        const text = renderSlnModel(sln, model, refs);
        expect(text).toContain('\t\tDebug|x64 = Debug|x64\r\n');
        expect(text).toContain('{11111111-1111-1111-1111-111111111111}.Debug|x64.ActiveCfg = Debug|x64\r\n');
        expect(text).toContain('{11111111-1111-1111-1111-111111111111}.Release|x64.Build.0 = Release|x64\r\n');
        expect(text).toContain('{22222222-2222-2222-2222-222222222222}.Debug|x64.ActiveCfg = Debug|Any CPU\r\n');
        expect(text).toContain('{11111111-1111-1111-1111-111111111111}.Debug|Any CPU.ActiveCfg = Debug|Any CPU\r\n');
    });

    it('.slnx: the platform, and a rule for App (a .slnx builds a .NET project in Any CPU without one); Lib needs none', () => {
        const slnx = '<Solution>\n  <Project Path="src/App/App.csproj" />\n  <Project Path="src/Lib/Lib.csproj" />\n</Solution>\n';
        const { model } = applyConfigurationRequest(readSlnxModel(slnx, refs), request, projects, files());
        const text = renderSlnxModel(slnx, model, refs);
        expect(text).toContain('<Platform Name="x64" />');
        expect(text).toMatch(/<Project Path="src\/App\/App\.csproj">\s*<Platform Solution="Debug\|x64" Project="x64" \/>\s*<Platform Solution="Release\|x64" Project="x64" \/>\s*<\/Project>/);
        expect(text).toContain('  <Project Path="src/Lib/Lib.csproj" />\n');
        const read = readSlnxModel(text, refs);
        expect(read.platforms).toEqual(['Any CPU', 'x64']);
        expect(resolveMapping(read, APP, 'Debug', 'x64').platform).toBe('x64');
        expect(resolveMapping(read, LIB, 'Debug', 'x64').platform).toBe('Any CPU');
    });
});
