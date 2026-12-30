// The copies a check works in: the Contoso sample or a fixture of src/__fixtures__ in the temp folder, and .sln files written for them.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { retarget } from '../frameworks.mjs';
import { repo, tempRoot } from './env.mjs';

/** Copy of the sample (Contoso) in /tmp with the given workspace settings and extra files (path below the folder -> text). */
export function prepareWorkspace(settings = {}, files = {}) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Contoso');
    // Without bin and obj, as a fresh checkout (CI) has it: what a check needs of a build, it builds itself
    cpSync(join(repo, 'scripts/screenshots/sample'), folder, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify(settings, null, 2));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(folder, path, '..'), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    retarget(folder);
    return { work, folder };
}

/** Copy of `src/__fixtures__/<name>` in /tmp (without its obj folders, whose paths point into the repository) with workspace settings and extra files */
export function prepareFixture(name, settings = {}, files = {}) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, name.split('/').pop());
    cpSync(join(repo, 'src/__fixtures__', name), folder, { recursive: true });
    const dropObj = dir => { for (const entry of readdirSync(dir)) { const full = join(dir, entry); if (statSync(full).isDirectory()) { if (entry === 'obj' || entry === 'bin') rmSync(full, { recursive: true, force: true }); else dropObj(full); } } };
    dropObj(folder);
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify(settings, null, 2));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(folder, path, '..'), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    retarget(folder);
    return { work, folder };
}

/** Makes the Contoso sample a .sln with the solution folders src (Shop.*) and tests (the test projects) instead of the .slnx */
export async function toSln(ws) {
    rmSync(join(ws.folder, 'Contoso.slnx'));
    writeSln(ws, 'Contoso.sln', {
        src: ['src/Shop.Api/Shop.Api.csproj', 'src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Storefront/Shop.Storefront.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'],
        tests: ['tests/Shop.Core.Tests/Shop.Core.Tests.csproj', 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'],
    });
}

/**
 * Writes a .sln as `dotnet new sln` and `dotnet sln add` make it (Debug and Release, Any CPU), with fixed GUIDs: `folders` maps a solution
 * folder ('' for the root) to its projects. Not `dotnet sln add` itself: on the CI runners (SDK 10.0.404) it also adds the referenced
 * projects and then refuses the next one as a duplicate, leaving the file without projects.
 */
export function writeSln(ws, file, folders) {
    const guid = n => `{${n.toString(16).padStart(8, '0').toUpperCase()}-0000-4000-8000-000000000000}`;
    let n = 1;
    const lines = ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17', 'VisualStudioVersion = 17.0.31903.59', 'MinimumVisualStudioVersion = 10.0.40219.1'];
    const projects = [];
    const nested = [];
    for (const [folder, paths] of Object.entries(folders)) {
        const folderGuid = folder ? guid(n++) : undefined;
        if (folder) lines.push(`Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "${folder}", "${folder}", "${folderGuid}"`, 'EndProject');
        for (const project of paths) {
            const projectGuid = guid(n++);
            const name = project.split('/').pop().replace(/\.\w+proj$/, '');
            lines.push(`Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "${name}", "${project.split('/').join('\\')}", "${projectGuid}"`, 'EndProject');
            projects.push(projectGuid);
            if (folderGuid) nested.push(`\t\t${projectGuid} = ${folderGuid}`);
        }
    }
    lines.push('Global', '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution', '\t\tDebug|Any CPU = Debug|Any CPU', '\t\tRelease|Any CPU = Release|Any CPU', '\tEndGlobalSection',
        '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution',
        ...projects.flatMap(g => ['Debug', 'Release'].flatMap(c => [`\t\t${g}.${c}|Any CPU.ActiveCfg = ${c}|Any CPU`, `\t\t${g}.${c}|Any CPU.Build.0 = ${c}|Any CPU`])),
        '\tEndGlobalSection', '\tGlobalSection(SolutionProperties) = preSolution', '\t\tHideSolutionNode = FALSE', '\tEndGlobalSection',
        ...(nested.length ? ['\tGlobalSection(NestedProjects) = preSolution', ...nested, '\tEndGlobalSection'] : []),
        'EndGlobal', '');
    writeFileSync(join(ws.folder, file), lines.join('\r\n'));
}
