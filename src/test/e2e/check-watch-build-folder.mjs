// #75 follow-up: the window-wide watchers of project and props files judged folders named build, packages, coverage... anywhere below
// the workspace folder, so a Directory.Build.props above Nuke's build/_build.csproj or a monorepo's packages/Lib/Lib.csproj changed nothing
// until the solution was opened again. Each props file is edited from outside to add a linked file to its project, one at a time; the
// link has to show in the tree. other/ is the control (a folder name that was never skipped).
// Not here: a new project file the solution lists (the project's own watcher, fixed in 1.5, refreshes the tree already) and node_modules
// staying ignored (src/test/unit/core/constants.test.ts, isExcludedProjectFile).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, settle, check, part, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const project = `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`;
const places = [['build', '_build', 'build/_build.csproj'], ['packages', 'Lib', 'packages/Lib/Lib.csproj'], ['other', 'Fresh', 'other/Fresh/Fresh.csproj']];
const files = {};
for (const [folder, name, file] of places) {
    files[file] = project;
    files[`shared/${name}.txt`] = `${name}\n`;
    files[`${folder}/Directory.Build.props`] = '<Project>\n</Project>\n';
}
const ws = prepareWorkspace({}, files);
const slnx = join(ws.folder, 'Contoso.slnx');
writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('<Folder Name="/src/">',
    places.map(([, , file]) => `<Project Path="${file}" />\n  `).join('') + '<Folder Name="/src/">'));
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    for (const [, name] of places) {
        await expandPath(win, tree, ['Contoso', name]);
    }
    await settle(win, tree);
    const shows = async row => {
        for (let i = 0; i < 80; i++) {
            if (await rowByName(tree, row).count() > 0) return true;
            await win.waitForTimeout(250);
        }
        return false;
    };

    await part('Directory.Build.props above a project under build/ and packages/', async () => {
        for (const [, name] of places) {
            check(`before: no ${name}Linked.txt`, await rowByName(tree, `${name}Linked.txt`).count() === 0);
        }
        // One at a time: an evaluation of one project must not hide a missed one
        for (const [folder, name] of places) {
            writeFileSync(join(ws.folder, folder, 'Directory.Build.props'),
                `<Project>\n  <ItemGroup>\n    <None Include="$(MSBuildThisFileDirectory)../shared/${name}.txt" Link="${name}Linked.txt" />\n  </ItemGroup>\n</Project>\n`);
            check(`${folder}/Directory.Build.props links ${name}Linked.txt into ${name}: it shows in the tree (no reload)`, await shows(`${name}Linked.txt`));
        }
    });
} finally {
    await app.close();
}
