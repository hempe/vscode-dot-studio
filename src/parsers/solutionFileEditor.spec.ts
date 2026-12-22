import { SolutionFileEditor } from './solutionFileEditor';

// #130: removing a project keeps the solution folders, also empty ones and the one it leaves empty
describe('SolutionFileEditor.removeProject', () => {
    const folder = '{2150E333-8FDC-42A3-9474-1A3956D46DE8}';
    const cs = '{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}';
    const a = '{AAAAAAAA-0000-0000-0000-000000000001}';
    const b = '{BBBBBBBB-0000-0000-0000-000000000002}';
    const c = '{CCCCCCCC-0000-0000-0000-000000000003}';
    const src = '{5C5C5C5C-0000-0000-0000-000000000004}';
    const empty = '{E0E0E0E0-0000-0000-0000-000000000005}';
    const lines = [
        `Project("${folder}") = "src", "src", "${src}"`, 'EndProject',
        `Project("${cs}") = "A", "A\\A.csproj", "${a}"`, 'EndProject',
        `Project("${cs}") = "B", "B\\B.csproj", "${b}"`,
        '\tProjectSection(ProjectDependencies) = postProject', `\t\t${a.toLowerCase()} = ${a.toLowerCase()}`, '\tEndProjectSection', 'EndProject',
        `Project("${cs}") = "C", "C\\C.csproj", "${c}"`,
        '\tProjectSection(ProjectDependencies) = postProject', `\t\t${a} = ${a}`, `\t\t${b} = ${b}`, '\tEndProjectSection', 'EndProject',
        `Project("${folder}") = "Empty", "Empty", "${empty}"`, 'EndProject',
        'Global',
        '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution',
        `\t\t${a}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, `\t\t${b}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, '\tEndGlobalSection',
        '\tGlobalSection(NestedProjects) = preSolution', `\t\t${a} = ${src}`, `\t\t${empty} = ${src}`, '\tEndGlobalSection',
        'EndGlobal', '',
    ];

    it('removes its block, configuration, nesting and the dependencies on it; folders and their nesting stay', () => {
        expect(SolutionFileEditor.removeProject(lines, a)).toEqual([
            `Project("${folder}") = "src", "src", "${src}"`, 'EndProject',
            `Project("${cs}") = "B", "B\\B.csproj", "${b}"`, 'EndProject',
            `Project("${cs}") = "C", "C\\C.csproj", "${c}"`,
            '\tProjectSection(ProjectDependencies) = postProject', `\t\t${b} = ${b}`, '\tEndProjectSection', 'EndProject',
            `Project("${folder}") = "Empty", "Empty", "${empty}"`, 'EndProject',
            'Global',
            '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution', `\t\t${b}.Debug|Any CPU.ActiveCfg = Debug|Any CPU`, '\tEndGlobalSection',
            '\tGlobalSection(NestedProjects) = preSolution', `\t\t${empty} = ${src}`, '\tEndGlobalSection',
            'EndGlobal', '',
        ]);
    });
});
