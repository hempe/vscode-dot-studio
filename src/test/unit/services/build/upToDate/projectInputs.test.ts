import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { msbuildFileFacts, resolveMsbuildPath, scanProject, scanProjectClosure } from '../../../../../services/build/upToDate/projectInputs';

let root: string;
const write = (relative: string, text = '') => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
};
const sdkProject = (body = '') => `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup>${body}</Project>`;
const inputsOf = async (project: string) => {
    const scanned = await scanProject(project);
    expect(scanned.unsure).toBeUndefined();
    return scanned.inputs.map(file => path.relative(root, file.path).split(path.sep).join('/'));
};

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'futd-inputs-'));
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

describe('msbuildFileFacts', () => {
    test('imports (not the SDK\'s), project references, item paths and HintPaths; comments are left out', () => {
        const facts = msbuildFileFacts(`<Project>
            <Import Project="Sdk.props" Sdk="Microsoft.NET.Sdk" />
            <Import Project="..\\build\\common.props" Condition="Exists('x')" />
            <!-- <Import Project="commented.props" /> -->
            <ItemGroup>
                <ProjectReference Include="..\\Lib\\Lib.csproj;..\\Other\\Other.csproj" />
                <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />
                <Using Include="System.Text" />
                <Compile Include="..\\Shared\\**\\*.cs" LinkBase="Shared" />
                <None Include="$(SolutionDir)readme.md" />
                <Reference Include="Legacy"><HintPath>..\\lib\\Legacy.dll</HintPath></Reference>
            </ItemGroup>
            <PropertyGroup><OutputPath>bin\\Debug\\</OutputPath></PropertyGroup>
        </Project>`);
        expect(facts.imports).toEqual(['..\\build\\common.props']);
        expect(facts.projectReferences).toEqual(['..\\Lib\\Lib.csproj', '..\\Other\\Other.csproj']);
        expect(facts.itemPaths).toEqual(['..\\Shared\\**\\*.cs', '$(SolutionDir)readme.md', '..\\lib\\Legacy.dll']);
        expect(facts.outputProperties).toEqual([{ name: 'OutputPath', value: 'bin\\Debug\\' }]);
    });
});

describe('resolveMsbuildPath', () => {
    test('the folder properties the check knows; undefined for any other property', () => {
        const dir = path.join(root, 'a');
        expect(resolveMsbuildPath('..\\x.props', dir, dir, dir)).toBe(path.join(root, 'x.props'));
        expect(resolveMsbuildPath('$(MSBuildThisFileDirectory)x.props', root, dir, root)).toBe(path.join(dir, 'x.props'));
        expect(resolveMsbuildPath('$(MSBuildProjectDirectory)/x.cs', root, root, dir)).toBe(path.join(dir, 'x.cs'));
        expect(resolveMsbuildPath('$(ProjectDir)x.cs', root, root, dir)).toBe(path.join(dir, 'x.cs'));
        expect(resolveMsbuildPath('$(SolutionDir)x.cs', root, root, dir)).toBeUndefined();
        expect(resolveMsbuildPath('@(Compile)', root, root, dir)).toBeUndefined();
    });
});

describe('scanProject', () => {
    test('every file under the project but bin, obj, dot folders and node_modules; the restore output and the files above it', async () => {
        write('Directory.Build.props', '<Project />');
        write('global.json', '{}');
        write('NuGet.Config', '<configuration />');
        write('src/Directory.Packages.props', '<Project />');
        const project = write('src/App/App.csproj', sdkProject());
        write('src/App/Program.cs');
        write('src/App/Pages/Index.cshtml');
        write('src/App/bin/Debug/net8.0/App.dll');
        write('src/App/obj/project.assets.json', '{}');
        write('src/App/obj/App.csproj.nuget.g.props');
        write('src/App/obj/Debug/net8.0/App.dll');
        write('src/App/.vs/state.json');
        write('src/App/node_modules/x/index.js');
        // A folder named bin below the root is not the output folder
        write('src/App/Assets/bin/data.txt');
        expect(await inputsOf(project)).toEqual([
            'Directory.Build.props', 'NuGet.Config', 'global.json', 'src/App/App.csproj', 'src/App/Assets/bin/data.txt', 'src/App/Pages/Index.cshtml',
            'src/App/Program.cs', 'src/App/obj/App.csproj.nuget.g.props', 'src/App/obj/project.assets.json', 'src/Directory.Packages.props',
        ].sort());
        expect((await scanProject(project)).outputs.map(file => path.basename(file.path))).toEqual(['App.dll']);
    });

    test('imports of the project and of Directory.Build.props, recursively; an import of Directory.Build.props above is known', async () => {
        write('Directory.Build.props', '<Project><Import Project="build/common.props" /></Project>');
        write('build/common.props', '<Project><Import Project="$(MSBuildThisFileDirectory)versions.props" /></Project>');
        write('build/versions.props', '<Project />');
        write('src/Directory.Build.props', `<Project><Import Project="$([MSBuild]::GetPathOfFileAbove('Directory.Build.props', '$(MSBuildThisFileDirectory)../'))" /></Project>`);
        const project = write('src/App/App.csproj', sdkProject('<Import Project="..\\shared.targets" />'));
        write('src/shared.targets', '<Project />');
        expect(await inputsOf(project)).toEqual(expect.arrayContaining(['build/common.props', 'build/versions.props', 'src/shared.targets', 'src/Directory.Build.props']));
    });

    test('items outside the project folder: a file, a glob (its folder), a HintPath', async () => {
        write('Shared/Util.cs');
        write('Shared/Deep/More.cs');
        write('lib/Legacy.dll');
        write('Other/Ignored.cs');
        const project = write('App/App.csproj', sdkProject('<ItemGroup><Compile Include="../Shared/**/*.cs" /><Reference Include="Legacy"><HintPath>..\\lib\\Legacy.dll</HintPath></Reference></ItemGroup>'));
        const inputs = await inputsOf(project);
        expect(inputs).toEqual(expect.arrayContaining(['Shared/Util.cs', 'Shared/Deep/More.cs', 'lib/Legacy.dll']));
        expect(inputs).not.toContain('Other/Ignored.cs');
    });

    test('cannot be checked: an import or item with an unknown property, an output folder elsewhere, another kind of project', async () => {
        expect((await scanProject(write('A/A.csproj', sdkProject('<Import Project="$(RepoRoot)eng/x.props" />')))).unsure).toBe('A.csproj imports $(RepoRoot)eng/x.props');
        expect((await scanProject(write('B/B.csproj', sdkProject('<ItemGroup><None Include="$(SolutionDir)x.txt" /></ItemGroup>')))).unsure).toBe('B.csproj has the item $(SolutionDir)x.txt');
        expect((await scanProject(write('C/C.csproj', sdkProject('<PropertyGroup><BaseOutputPath>..\\out\\</BaseOutputPath></PropertyGroup>')))).unsure).toMatch(/sets BaseOutputPath/);
        expect((await scanProject(write('D/D.csproj', sdkProject('<PropertyGroup><UseArtifactsOutput>true</UseArtifactsOutput></PropertyGroup>')))).unsure).toMatch(/sets UseArtifactsOutput/);
        expect((await scanProject(write('E/E.sqlproj', '<Project />'))).unsure).toBe('not a .NET project file');
        // A Directory.Build.props above moves every project's output
        write('F/Directory.Build.props', '<Project><PropertyGroup><ArtifactsPath>$(MSBuildThisFileDirectory)artifacts</ArtifactsPath></PropertyGroup></Project>');
        expect((await scanProject(write('F/G/G.csproj', sdkProject()))).unsure).toMatch(/Directory\.Build\.props sets ArtifactsPath/);
    });

    test('an old-style project: its toolset imports and its bin\\Debug\\ output path are fine', async () => {
        const project = write('Old/Old.csproj', `<Project ToolsVersion="15.0">
            <Import Project="$(MSBuildExtensionsPath)\\$(MSBuildToolsVersion)\\Microsoft.Common.props" Condition="Exists('...')" />
            <PropertyGroup><OutputPath>bin\\Debug\\</OutputPath><IntermediateOutputPath>obj\\$(Configuration)\\</IntermediateOutputPath></PropertyGroup>
            <Import Project="$(MSBuildToolsPath)\\Microsoft.CSharp.targets" />
        </Project>`);
        expect((await scanProject(project)).unsure).toBeUndefined();
    });

    test('a database or log the app writes into its folder is no input, unless an MSBuild file names it', async () => {
        const project = write('Web/Web.csproj', sdkProject('<PackageReference Include="Microsoft.Extensions.Logging" Version="10.0.0" />'));
        write('Web/shop.db');
        write('Web/shop.db-wal');
        write('Web/logs/app.log');
        expect(await inputsOf(project)).toEqual(['Web/Web.csproj']);
        write('Web/Web.csproj', sdkProject('<ItemGroup><None Update="shop.db" CopyToOutputDirectory="PreserveNewest" /></ItemGroup>'));
        expect(await inputsOf(project)).toEqual(['Web/Web.csproj', 'Web/shop.db']);
        write('Web/Web.csproj', sdkProject('<ItemGroup><Content Include="logs\\**" /></ItemGroup>'));
        expect(await inputsOf(project)).toEqual(['Web/Web.csproj', 'Web/logs/app.log']);
        write('Web/Web.csproj', sdkProject('<ItemGroup><None Include="*.db-wal" /></ItemGroup>'));
        // `*.db-wal` names `*.db` too: a match too many builds more often, never less
        expect(await inputsOf(project)).toEqual(['Web/Web.csproj', 'Web/shop.db', 'Web/shop.db-wal']);
    });

    test('the closure: referenced projects, transitively, each once', async () => {
        write('Core/Core.csproj', sdkProject());
        write('Lib/Lib.csproj', sdkProject('<ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup>'));
        const app = write('App/App.csproj', sdkProject('<ItemGroup><ProjectReference Include="..\\Lib\\Lib.csproj" /><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup>'));
        const closure = await scanProjectClosure([app]);
        expect(closure.map(project => path.basename(project.projectPath))).toEqual(['App.csproj', 'Core.csproj', 'Lib.csproj']);
        expect(closure[0].references.map(reference => path.basename(reference))).toEqual(['Core.csproj', 'Lib.csproj']);
    });
});
