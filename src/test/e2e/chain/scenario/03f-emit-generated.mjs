// Chapter 3, part f: `shinobi.build.emitGeneratedFiles` off (check-emit-generated.mjs's second run; its first, the setting on, is chapter
// 4's 4.2: the generator lists its files). Off, a build writes no generator output: Riok.Mapperly under Shop.Core > Dependencies >
// Analyzers has nothing to expand. Shop.Core's generated folder of the earlier builds is deleted first (the check started from a copy
// without one). A detour: the setting goes back afterwards.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, debugOutput, fresh, json, recorded } from '../steps-lib.mjs';
import { build } from '../helpers/p3.mjs';

/** The generated folders below a project's obj (obj/Debug/<tfm>/generated) */
function generatedFolders(dir) {
    const found = [];
    const walk = (folder, depth) => {
        for (const entry of existsSync(folder) && depth < 4 ? readdirSync(folder, { withFileTypes: true }) : []) {
            if (!entry.isDirectory()) continue;
            if (entry.name === 'generated') found.push(join(folder, entry.name));
            else walk(join(folder, entry.name), depth + 1);
        }
    };
    walk(dir, 0);
    return found;
}

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    steps: [
        {
            id: '3.55', title: 'emitGeneratedFiles off: after a build the source generator Riok.Mapperly has no files', budget: 420, detour: true,
            tour: {
                do: 'Set `"shinobi.build.emitGeneratedFiles": false`; press **Ctrl+Shift+B**; expand **Shop.Core** > **Dependencies** > **Analyzers**.',
                expect: 'Riok.Mapperly is listed with nothing to expand (no generator output written).',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const settingsFile = ctx.at('.vscode', 'settings.json');
                const settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8') || '{}') : {};
                writeFileSync(settingsFile, json({ ...settings, 'shinobi.build.emitGeneratedFiles': false }));
                for (const folder of generatedFolders(ctx.at('src/Shop.Core/obj'))) rmSync(folder, { recursive: true, force: true });
                const dll = ctx.at(debugOutput('src/Shop.Web', 'Shop.Web'));
                rmSync(dll, { force: true });
                ctx.record('build-ran', await build(ctx, () => existsSync(dll), 300), dll);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.settle(ctx.win, tree, 3000);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Analyzers']);
                // Riok.Mapperly: a generator whose name no project row shares
                let info;
                const ok = await ctx.waitFor(async () => (info = await ctx.L.rowInfo(tree, 'Riok.Mapperly')) && info.expandable === false, 10, 250);
                ctx.record('generator-no-files', !!ok, `${json(info)}; generated folders ${json(generatedFolders(ctx.at('src/Shop.Core/obj')))}`);
            },
            expect: recorded(['build-ran', 'generator-no-files']),
        },
    ],
};
