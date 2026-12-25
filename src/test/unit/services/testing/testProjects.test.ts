import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chooseTestFramework, isTestProjectCandidate, msbuildOutput, multiTargetFrameworks, ProjectReadError, parseRuntimeMajors, parseTestProperties, pickTestFramework, testAppCommand, testPackagesNotRestored, testProjectFrom, TestProject } from '../../../../services/testing/testProjects';
import { projectTextWithBuildProps } from '../../../../parsers/buildProps';

const project = (items: string, properties = '') =>
    `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework>${properties}</PropertyGroup><ItemGroup>${items}</ItemGroup></Project>`;

describe('test projects', () => {
    it('recognizes test frameworks and test SDKs', () => {
        expect(isTestProjectCandidate(project('<PackageReference Include="xunit.v3" Version="3.2.2" />'))).toBe(true);
        expect(isTestProjectCandidate(project('<PackageReference Include="MSTest" Version="4.0.1" />'))).toBe(true);
        expect(isTestProjectCandidate(project('<PackageReference Include="TUnit" Version="0.1" />'))).toBe(true);
        expect(isTestProjectCandidate(project('<PackageReference Include="NUnit" Version="4.0" />'))).toBe(true);
        expect(isTestProjectCandidate(project('<PackageReference Include="Microsoft.NET.Test.Sdk" Version="17" />'))).toBe(true);
        expect(isTestProjectCandidate('<Project Sdk="MSTest.Sdk/3.6.4"></Project>')).toBe(true);
        expect(isTestProjectCandidate(project('', '<IsTestProject>true</IsTestProject>'))).toBe(true);
    });

    it('leaves other projects out', () => {
        expect(isTestProjectCandidate(project('<PackageReference Include="Newtonsoft.Json" Version="13" />'))).toBe(false);
        expect(isTestProjectCandidate(project('<PackageReference Include="xunit.abstractions" Version="2" />'))).toBe(false);
    });

    it('reads what MSBuild says about the project', () => {
        expect(parseTestProperties('{"Properties":{"IsTestingPlatformApplication":"true","TargetPath":"/r/X3.dll"}}'))
            .toEqual({ testingPlatform: true, targetPath: '/r/X3.dll' });
        expect(parseTestProperties('{"Properties":{"IsTestingPlatformApplication":"","TargetPath":"/r/T.dll"}}'))
            .toEqual({ testingPlatform: false, targetPath: '/r/T.dll' });
        expect(parseTestProperties('{"Properties":{"IsTestingPlatformApplication":"false","TargetPath":"/r/N.dll","VSTestConsolePath":"/sdk/vstest.console.dll"}}'))
            .toEqual({ testingPlatform: false, targetPath: '/r/N.dll', vstestConsolePath: '/sdk/vstest.console.dll' });
        expect(parseTestProperties('error MSB1009')).toEqual({ testingPlatform: false });
    });

    it('says why MSBuild could not read the project (its error output) instead of an empty answer (#77)', () => {
        const json = '{"Properties":{"TargetPath":"/r/X3.dll"}}';
        expect(msbuildOutput(null, json, '')).toBe(json);
        // An exit code with the JSON there (a warning treated as an error): the answer counts
        expect(msbuildOutput(new Error('exit 1'), json, '')).toBe(json);
        const stderr = '/r/X3.csproj(3,3): error MSB4025: The project file could not be loaded. The \'PropertyGroup\' start tag on line 2 position 2 does not match the end tag of \'PropertyGrup\'. Line 3, position 3.\n';
        let thrown: unknown;
        try {
            msbuildOutput(new Error('Command failed'), '', stderr);
        } catch (error) {
            thrown = error;
        }
        expect(thrown).toBeInstanceOf(ProjectReadError);
        expect((thrown as Error).message).toBe(stderr.trim());
        expect(() => msbuildOutput(new Error('Command failed'), '\n', '')).toThrow('Command failed');
        expect(() => msbuildOutput(new Error('x'), 'X.csproj : error MSB4236: The SDK \'Microsoft.NET.Sdk\' specified could not be found.\n', '')).toThrow(/MSB4236/);
    });

    // 1.5 review nit 21: a timeout or a missing dotnet said "The project file cannot be read"
    it('tells a timeout and a missing dotnet from an unreadable project', () => {
        const failure = (error: Error) => { try { msbuildOutput(error, '', ''); } catch (thrown) { return thrown as ProjectReadError; } throw new Error('no error'); };
        expect(failure(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })).kind).toBe('timeout');
        expect(failure(Object.assign(new Error('spawn dotnet ENOENT'), { code: 'ENOENT' })).kind).toBe('noDotnet');
        expect(failure(new Error('Command failed')).kind).toBe('unreadable');
        expect(failure(new Error('Command failed'))).toBeInstanceOf(ProjectReadError);
    });
});

describe('the framework a multi-targeted test project runs on', () => {
    const pick = (frameworks: string, runtimes: number[]) => pickTestFramework(frameworks.split(';'), runtimes);

    it('takes the highest modern framework an installed runtime supports', () => {
        expect(pick('net8.0;net9.0;net472', [8, 10])).toBe('net8.0');
        expect(pick('net8.0;net9.0;net472', [8, 9, 10])).toBe('net9.0');
        expect(pick('net10.0;net8.0', [8])).toBe('net8.0');
        expect(pick('netstandard2.0;net8.0', [8, 10])).toBe('net8.0');
        expect(pick('netcoreapp3.1;net6.0-windows', [3, 6])).toBe('net6.0-windows');
    });

    it('takes the highest modern framework when no runtime fits, else the first', () => {
        expect(pick('net8.0;net9.0;net472', [])).toBe('net9.0');
        expect(pick('netstandard2.0;net8.0', [10])).toBe('net8.0');
        expect(pick('net472', [8, 10])).toBe('net472');
        expect(pick('net48;net472', [8])).toBe('net48');
        expect(pick('netcoreapp2.1;net461', [8])).toBe('netcoreapp2.1');
    });

    it('reads the installed runtime versions', () => {
        expect(parseRuntimeMajors([
            'Microsoft.AspNetCore.App 10.0.11 [/usr/share/dotnet/shared/Microsoft.AspNetCore.App]',
            'Microsoft.NETCore.App 8.0.30 [/usr/share/dotnet/shared/Microsoft.NETCore.App]',
            'Microsoft.NETCore.App 10.0.11 [/usr/share/dotnet/shared/Microsoft.NETCore.App]',
            'Microsoft.WindowsDesktop.App 9.0.1 [C:\\Program Files\\dotnet\\shared\\Microsoft.WindowsDesktop.App]',
        ].join('\r\n'))).toEqual([8, 10]);
        expect(parseRuntimeMajors('')).toEqual([]);
    });

    it('reads the frameworks of a multi-targeted project from MSBuild', () => {
        expect(multiTargetFrameworks('{"Properties":{"TargetFramework":"","TargetFrameworks":"net8.0; net9.0;net472;"}}')).toEqual(['net8.0', 'net9.0', 'net472']);
        expect(multiTargetFrameworks('{"Properties":{"TargetFramework":"net10.0","TargetFrameworks":""}}')).toEqual([]);
        expect(multiTargetFrameworks('error MSB1009')).toEqual([]);
    });
});

describe('the selected framework (Select Framework) and the test framework', () => {
    const choose = (frameworks: string, selected?: string, runtimes = [8, 10]) => chooseTestFramework(frameworks.split(';'), runtimes, selected)!;

    it('takes the selected framework when the project targets it', () => {
        expect(choose('net8.0;net10.0', 'net8.0')).toEqual({ framework: 'net8.0', reason: 'the selected framework' });
        expect(choose('net8.0;net9.0', 'net9.0').framework).toBe('net9.0');
    });

    it('takes net472 when it is selected, even with modern frameworks next to it', () => {
        expect(choose('net8.0;net472;net10.0', 'net472').framework).toBe('net472');
    });

    it('picks automatically when the selected framework is not one of the project\'s', () => {
        expect(choose('net8.0;net472', 'net10.0')).toEqual({
            framework: 'net8.0',
            reason: 'automatic: the selected framework net10.0 is not one of net8.0, net472; the highest .NET with an installed runtime',
        });
    });

    it('picks automatically when no framework is selected', () => {
        expect(choose('net8.0;net9.0;net472', undefined)).toEqual({ framework: 'net8.0', reason: 'automatic: the highest .NET with an installed runtime' });
        expect(choose('net9.0;net472', undefined, [8]).reason).toBe('automatic: no installed runtime fits, the highest .NET');
        expect(choose('net48;net472', undefined)).toEqual({ framework: 'net48', reason: 'automatic: no modern .NET, the first framework' });
    });
});

describe('the run settings file of a test project', () => {
    it('reads the run settings file, relative to the project folder when MSBuild gives a relative path', () => {
        const projectPath = path.resolve('repo', 'tests', 'A', 'A.csproj');
        const json = (runSettings: string) => JSON.stringify({ Properties: { IsTestingPlatformApplication: 'false', TargetPath: path.resolve('repo', 'A.dll'), RunSettingsFilePath: runSettings } });
        expect(testProjectFrom(projectPath, json(path.join(path.dirname(projectPath), '..', 'team.runsettings')))?.runSettingsPath)
            .toBe(path.resolve('repo', 'tests', 'team.runsettings'));
        expect(testProjectFrom(projectPath, json('local.runsettings'))?.runSettingsPath).toBe(path.resolve('repo', 'tests', 'A', 'local.runsettings'));
        expect(testProjectFrom(projectPath, json(''))).not.toHaveProperty('runSettingsPath');
        expect(testProjectFrom(projectPath, 'error MSB1009')).toBeUndefined();
    });

    it('keeps the framework choice of a multi-targeted project', () => {
        const json = JSON.stringify({ Properties: { IsTestingPlatformApplication: 'false', TargetPath: '/r/bin/net472/A.dll', VSTestConsolePath: '/sdk/vstest.console.dll' } });
        expect(testProjectFrom('/r/A.csproj', json, 'net472', { framework: 'net472', reason: 'the selected framework' })).toEqual({
            projectPath: '/r/A.csproj', targetPath: '/r/bin/net472/A.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll',
            targetFramework: 'net472', frameworkReason: 'the selected framework', netFramework: true,
        });
    });
});

describe('projects MSBuild says are no test project', () => {
    const json = (isTestProject: string, platform = '') => JSON.stringify({ Properties: { IsTestProject: isTestProject, IsTestingPlatformApplication: platform, TargetPath: '/r/A.dll', VSTestConsolePath: '/sdk/vstest.console.dll' } });

    it('drops a library that only sits below a props file naming test packages', () => {
        expect(testProjectFrom('/r/Lib/Lib.csproj', json(''))).toBeUndefined();
        expect(testProjectFrom('/r/Lib/Lib.csproj', json('false'))).toBeUndefined();
    });

    it('keeps a project that was never restored: its IsTestProject comes from the packages\' props, which are missing yet', () => {
        const unrestored = JSON.stringify({ Properties: { IsTestProject: '', IsTestingPlatformApplication: '', TargetPath: '/r/A.dll', VSTestConsolePath: '/sdk/vstest.console.dll', ProjectAssetsFile: '/r/T/obj/project.assets.json' } });
        expect(testProjectFrom('/r/T/T.csproj', unrestored, undefined, undefined, () => false)).toMatchObject({ targetPath: '/r/A.dll', notRestored: true, assetsFile: '/r/T/obj/project.assets.json' });
        expect(testProjectFrom('/r/Lib/Lib.csproj', unrestored, undefined, undefined, () => true)).toBeUndefined();
    });

    it('keeps a project whose new test package is not restored yet (a package added from outside): it is a test project once built', () => {
        const restored = JSON.stringify({ Properties: { IsTestProject: '', IsTestingPlatformApplication: '', TargetPath: '/r/A.dll', VSTestConsolePath: '/sdk/vstest.console.dll', ProjectAssetsFile: '/r/T/obj/project.assets.json' } });
        expect(testProjectFrom('/r/T/T.csproj', restored, undefined, undefined, () => true, () => true)).toMatchObject({ targetPath: '/r/A.dll', notRestored: true });
        expect(testProjectFrom('/r/Lib/Lib.csproj', restored, undefined, undefined, () => true, () => false)).toBeUndefined();
    });

    it('keeps projects MSBuild calls test projects, or Microsoft.Testing.Platform apps', () => {
        expect(testProjectFrom('/r/T/T.csproj', json('true'))).toBeDefined();
        expect(testProjectFrom('/r/T/T.csproj', json('', 'true'))).toBeDefined();
    });
});

describe('test packages from Directory.Build.props (review A5-10)', () => {
    let dir: string;
    const write = (relative: string, content: string) => {
        fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
        fs.writeFileSync(path.join(dir, relative), content);
        return path.join(dir, relative);
    };
    beforeEach(() => { dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-props-'))); });
    afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

    it('finds a project whose packages come from a Directory.Build.props above it', () => {
        write('tests/Directory.Build.props', "<Project><ItemGroup><PackageReference Include='xunit' Version='2.9.0' /><PackageReference Include=\"Microsoft.NET.Test.Sdk\" Version=\"17\" /></ItemGroup></Project>");
        const tests = write('tests/Shop.Tests/Shop.Tests.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');
        expect(isTestProjectCandidate(projectTextWithBuildProps(tests))).toBe(true);
    });

    it('does not take a project that is not below that props file', () => {
        write('tests/Directory.Build.props', "<Project><ItemGroup><PackageReference Include='xunit' Version='2.9.0' /></ItemGroup></Project>");
        const app = write('src/App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk"></Project>');
        expect(isTestProjectCandidate(projectTextWithBuildProps(app))).toBe(false);
    });

    it('reads single-quoted package references in the project itself', () => {
        expect(isTestProjectCandidate("<Project><ItemGroup><PackageReference Include='NUnit' Version='4' /></ItemGroup></Project>")).toBe(true);
    });
});

describe('testAppCommand', () => {
    const exe = { projectPath: '/r/T.csproj', targetPath: '/r/bin/net472/T.exe', testingPlatform: true, netFramework: true } as TestProject;
    const dll = { projectPath: '/r/T.csproj', targetPath: '/r/bin/net10.0/T.dll', testingPlatform: true } as TestProject;

    it('starts a .NET Framework app on its own on Windows and under Mono elsewhere', () => {
        expect(testAppCommand(exe, ['--server'], 'win32')).toEqual({ command: '/r/bin/net472/T.exe', args: ['--server'] });
        expect(testAppCommand(exe, ['--server'], 'linux')).toEqual({ command: 'mono', args: ['/r/bin/net472/T.exe', '--server'] });
        expect(testAppCommand(exe, ['--server'], 'darwin')).toEqual({ command: 'mono', args: ['/r/bin/net472/T.exe', '--server'] });
    });

    it('starts a .NET app with dotnet', () => {
        expect(testAppCommand(dll, ['--server'], 'win32')).toEqual({ command: 'dotnet', args: ['/r/bin/net10.0/T.dll', '--server'] });
    });
});

describe('test packages a project references that its restore does not have yet', () => {
    const assets = (...packages: string[]) => JSON.stringify({ project: { frameworks: {
        'net8.0': { dependencies: Object.fromEntries(packages.map(id => [id, { target: 'Package', version: '[1.0.0, )' }])) },
    } } });
    const project = (...packages: string[]) => `<Project Sdk="Microsoft.NET.Sdk"><ItemGroup>${packages.map(id => `<PackageReference Include="${id}" Version="1.0.0" />`).join('')}</ItemGroup></Project>`;

    it('finds a test package in the project file that the assets file does not list', () => {
        expect(testPackagesNotRestored(project('Newtonsoft.Json', 'MSTest'), assets('Newtonsoft.Json'))).toBe(true);
        expect(testPackagesNotRestored(project('xunit.v3'), assets())).toBe(true);
    });

    it('finds none when the restore has them, or the project names no test package', () => {
        expect(testPackagesNotRestored(project('MSTest'), assets('mstest'))).toBe(false);
        expect(testPackagesNotRestored(project('Newtonsoft.Json'), assets())).toBe(false);
    });

    it('leaves out conditional references, which a restore leaves out when the condition is false (a library is no test project forever)', () => {
        const conditional = '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="xunit" Version="2.9.3" Condition="\'$(Configuration)\' == \'Test\'" /></ItemGroup></Project>';
        expect(testPackagesNotRestored(conditional, assets())).toBe(false);
        const conditionalGroup = '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup Condition="\'$(IsTestProject)\' == \'true\'"><PackageReference Include="xunit" Version="2.9.3" /></ItemGroup><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>';
        expect(testPackagesNotRestored(conditionalGroup, assets('Newtonsoft.Json'))).toBe(false);
        // An unconditional one next to them still counts
        expect(testPackagesNotRestored(conditional.replace('</ItemGroup>', '<PackageReference Include="MSTest" Version="4.0.1" /></ItemGroup>'), assets())).toBe(true);
    });

    it('takes an unreadable assets file as no answer', () => {
        expect(testPackagesNotRestored(project('MSTest'), 'not json')).toBe(false);
    });
});
