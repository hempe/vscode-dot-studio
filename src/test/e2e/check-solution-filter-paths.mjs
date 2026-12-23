// docs/roadmap.md A1-13, solution filters (.slnf) and Windows paths, for a .sln and a .slnx:
// - a filter as Visual Studio writes it (projects with backslashes) opens: "Shop (2 of 9 projects)"
// - the filter changed outside (a project added, as a pull brings it) opens again with it: "Shop (3 of 9 projects)"; this goes through
//   the `**/*.sln*` watcher and compares its path with the open filter's
// - with a project unloaded, Build on the solution builds the temporary filter the extension writes: MSBuild accepts it (`dotnet restore`
//   of that file: no MSB5028 "the filter contains a project that is not in the solution", which MSBuild on Windows reported for entries
//   with / until MSBuild 18.3; the filters are written with backslashes now, as Visual Studio writes them)
// - Save As Solution Filter... writes a filter that MSBuild accepts too
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, settle, check, part, contextMenu, pickQuick, quickInput, answerFileDialog, toSln,
} from './lib.mjs';

const dotnet = async (args, cwd) => {
    try {
        const { stdout, stderr } = await promisify(execFile)('dotnet', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
        return { ok: true, output: stdout + stderr };
    } catch (e) {
        return { ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}${e.message}` };
    }
};
console.log('MSBuild', (await dotnet(['msbuild', '-version', '-nologo'])).output.trim().split(/\r?\n/).pop());

/** The temporary build filter of the extension (UnloadedProjects.filterPath: <temp>/shinobi-dotnet-<user>/slnf/<hash>/<solution>.slnf) newer than `since` */
function buildFilter(since) {
    const root = join(tmpdir(), `shinobi-dotnet-${userInfo().username}`, 'slnf');
    if (!existsSync(root)) return undefined;
    return readdirSync(root).map(dir => join(root, dir, 'Contoso.slnf')).filter(file => existsSync(file) && statSync(file).mtimeMs >= since)
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

for (const format of ['sln', 'slnx']) {
    const ws = prepareWorkspace({});
    if (format === 'sln') await toSln(ws);
    const solution = `Contoso.${format}`;
    const total = 9;
    const shopFilter = join(ws.folder, 'Shop.slnf');
    const filter = projects => JSON.stringify({ solution: { path: solution, projects } }, null, 2) + '\n';
    writeFileSync(shopFilter, filter(['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj']));

    const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const until = async (fn, seconds = 15) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
        const solutionText = async () => (await rowByName(tree, 'Contoso').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const palette = async title => {
            await win.keyboard.press('Control+Shift+p');
            await quickInput(win);
            await win.keyboard.type(title);
            await pickQuick(win, new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
        };

        await part(`${format}: open a filter with backslashes`, async () => {
            await palette('.NET: Open Solution...');
            await pickQuick(win, /^Shop\.slnf/);
            check(`${format}: Shop.slnf opens: "Shop (2 of ${total} projects)"`, await until(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`), 30), await solutionText());
        });

        await part(`${format}: filter changed outside`, async () => {
            writeFileSync(shopFilter, filter(['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj', 'src\\Shop.Worker\\Shop.Worker.csproj']));
            check(`${format}: Shop.Worker added to Shop.slnf outside: "Shop (3 of ${total} projects)"`,
                await until(async () => (await solutionText()).includes(`Shop (3 of ${total} projects)`), 30), await solutionText());
        });

        await part(`${format}: build with a project unloaded`, async () => {
            await expandPath(win, tree, ['Contoso', 'src']);
            await settle(win, tree, 1000);
            await contextMenu(win, tree, 'Shop.Worker', ['Unload Project']);
            check(`${format}: Shop.Worker unloaded`, await until(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`)), await solutionText());
            const since = Date.now() - 1000;
            await contextMenu(win, tree, 'Contoso', ['Build']);
            let file;
            await until(async () => !!(file = buildFilter(since)), 30);
            check(`${format}: Build wrote the temporary build filter`, !!file, join(tmpdir(), `shinobi-dotnet-${userInfo().username}`, 'slnf'));
            if (!file) return;
            const text = readFileSync(file, 'utf8');
            console.log(`${format}: build filter ${text.replace(/\s+/g, ' ')}`);
            check(`${format}: its projects are written with backslashes, as Visual Studio writes them`, /"src\\\\Shop\.Web\\\\Shop\.Web\.csproj"/.test(text), text);
            check(`${format}: it lists Shop.Web and Shop.Core, not Shop.Worker`, /Shop\.Web\.csproj/.test(text) && /Shop\.Core\.csproj/.test(text) && !/Shop\.Worker/.test(text), text);
            // Let the build in the terminal get ahead (it restores too); the restore below reads the same filter
            await win.waitForTimeout(5000); // deliberate: a head start for the build before the restore runs on the same filter; the check is on the restore's own result
            const restore = await dotnet(['restore', file], ws.folder);
            check(`${format}: MSBuild accepts the build filter (dotnet restore, no MSB5028)`, restore.ok && !/MSB5028/.test(restore.output), restore.output.slice(-1500));
        });

        await part(`${format}: save as filter`, async () => {
            const webFilter = join(ws.folder, 'Web.slnf');
            await contextMenu(win, tree, 'Contoso', ['Save As Solution Filter...']);
            await answerFileDialog(win, webFilter);
            check(`${format}: Web.slnf is written`, await until(() => existsSync(webFilter) && readFileSync(webFilter, 'utf8').includes('projects')), webFilter);
            if (!existsSync(webFilter)) return;
            console.log(`${format}: Web.slnf ${readFileSync(webFilter, 'utf8').replace(/\s+/g, ' ')}`);
            check(`${format}: Web.slnf names its projects with backslashes`, /"src\\\\Shop\.Web\\\\Shop\.Web\.csproj"/.test(readFileSync(webFilter, 'utf8')), readFileSync(webFilter, 'utf8'));
            const restore = await dotnet(['restore', webFilter], ws.folder);
            check(`${format}: MSBuild accepts Web.slnf (dotnet restore, no MSB5028)`, restore.ok && !/MSB5028/.test(restore.output), restore.output.slice(-1500));
        });
    } finally {
        await app.close();
    }
}
