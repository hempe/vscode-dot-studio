// docs/roadmap.md A1-15, renaming a project from the tree (F2 / Rename), for a .sln and a .slnx:
// - Shop.Core renamed to Shop.Domain: the file, the solution entry and the five ProjectReferences follow, the tree shows Shop.Domain,
//   `dotnet sln list` names the new file
// - the rename is all or nothing: with the solution file read-only, Rename on Shop.Worker shows an error and leaves Shop.Worker.csproj and
//   the solution file as they were (before the fix the project file was renamed and the solution still named the old one); with a
//   referencing project read-only, everything written so far is put back
// - Windows: the solution file held open by another program without sharing (as Visual Studio or a sync tool may): the same; once it is
//   free, the rename goes through
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, settle, check, part, renameRow, toSln, waitForToast, clearToasts } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const referencing = ['src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj', 'tests/Shop.Core.Tests/Shop.Core.Tests.csproj',
    'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'];

for (const format of ['sln', 'slnx']) {
    const ws = prepareWorkspace({});
    if (format === 'sln') await toSln(ws);
    const solution = join(ws.folder, `Contoso.${format}`);
    const file = relative => join(ws.folder, ...relative.split('/'));
    const read = relative => existsSync(file(relative)) ? readFileSync(file(relative), 'utf8') : undefined;
    /** The texts of the solution file and every project file, to compare before and after */
    const snapshot = () => Object.fromEntries([`Contoso.${format}`, 'src/Shop.Core/Shop.Core.csproj', 'src/Shop.Core/Shop.Domain.csproj',
        'src/Shop.Core/Shop.Model.csproj', 'src/Shop.Worker/Shop.Service.csproj', ...referencing].map(relative => [relative, read(relative)]));

    const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const until = async (fn, seconds = 15) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
        const shows = name => rowByName(tree, name).count().then(n => n > 0);
        await expandPath(win, tree, ['Contoso', 'src']);
        await settle(win, tree, 1000);

        await part(`${format}: rename`, async () => {
            await renameRow(win, tree, 'Shop.Core', 'Shop.Domain');
            const renamed = 'src/Shop.Core/Shop.Domain.csproj';
            check(`${format}: Shop.Core.csproj is now Shop.Domain.csproj`, await until(() => existsSync(file(renamed))) && !existsSync(file('src/Shop.Core/Shop.Core.csproj')));
            check(`${format}: the solution names it`, /src[\\/]Shop\.Core[\\/]Shop\.Domain\.csproj/.test(readFileSync(solution, 'utf8')), readFileSync(solution, 'utf8').slice(0, 800));
            const stale = referencing.filter(relative => !/Shop\.Core\\Shop\.Domain\.csproj/.test(read(relative) ?? ''));
            check(`${format}: the five references follow`, stale.length === 0, JSON.stringify(stale));
            check(`${format}: the tree shows Shop.Domain`, await until(() => shows('Shop.Domain')) && !await shows('Shop.Core'));
            const list = execFileSync('dotnet', ['sln', solution, 'list'], { encoding: 'utf8' });
            check(`${format}: dotnet sln list names Shop.Domain.csproj`, /Shop\.Domain\.csproj/.test(list), list);
        });

        await part(`${format}: solution file read-only`, async () => {
            await clearToasts(win);
            const before = snapshot();
            chmodSync(solution, 0o444);
            try {
                await renameRow(win, tree, 'Shop.Worker', 'Shop.Service');
                const error = await waitForToast(win, /Error renaming/, 15);
                check(`${format}: an error says the rename failed`, !!error);
                const changedFiles = () => { const after = snapshot(); return Object.keys(before).filter(key => before[key] !== after[key]); };
                await checkEventually(`${format}: nothing changed on disk (Shop.Worker.csproj kept, the solution as it was)`, changedFiles, changed => changed.length === 0, { timeout: 10000 });
                check(`${format}: the tree still shows Shop.Worker`, await until(() => shows('Shop.Worker')) && !await shows('Shop.Service'));
            } finally {
                chmodSync(solution, 0o644);
            }
        });

        await part(`${format}: referencing project read-only`, async () => {
            await clearToasts(win);
            // The tests come after Shop.Web and Shop.Worker: their references are written first and must be put back
            const locked = file('tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj');
            const before = snapshot();
            chmodSync(locked, 0o444);
            try {
                await renameRow(win, tree, 'Shop.Domain', 'Shop.Model');
                check(`${format}: an error says the rename failed`, !!await waitForToast(win, /Error renaming/, 15));
                const changedFiles = () => { const after = snapshot(); return Object.keys(before).filter(key => before[key] !== after[key]); };
                await checkEventually(`${format}: everything is put back (project file, solution, references)`, changedFiles, changed => changed.length === 0, { timeout: 10000 });
                check(`${format}: the tree still shows Shop.Domain`, await until(() => shows('Shop.Domain')) && !await shows('Shop.Model'));
            } finally {
                chmodSync(locked, 0o644);
            }
        });

        if (process.platform === 'win32') {
            await part(`${format}: solution file locked by another program`, async () => {
                await clearToasts(win);
                const before = snapshot();
                // PowerShell opens the file without sharing (FileShare.None) and keeps it until it is killed below: reading and writing it fail
                // meanwhile. A failed open stops the script (no "locked"). The first PowerShell of a fresh runner can take longer than 15 s to
                // start (run 50408482202: no "locked" within 15 s for the .sln, 0.4 s for the .slnx after it), so the wait is long, and the
                // rename is only tried once the lock is held: otherwise it would rename the free file and the parts below would test nothing
                const script = `$ErrorActionPreference = 'Stop'; $f = [IO.File]::Open('${solution.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); Write-Output locked; Start-Sleep -Seconds 300; $f.Close()`;
                const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
                let holderErrors = '';
                holder.stderr.on('data', d => { holderErrors += String(d); });
                const locked = await new Promise(resolve => { holder.stdout.on('data', d => { if (/locked/.test(String(d))) resolve(true); }); holder.on('exit', () => resolve(false)); setTimeout(() => resolve(false), 90000); });
                check(`${format}: the solution file is locked`, locked, holderErrors.trim().slice(0, 400));
                if (!locked) { holder.kill(); return; }
                try {
                    await renameRow(win, tree, 'Shop.Worker', 'Shop.Service');
                    check(`${format}: locked: an error says the rename failed`, !!await waitForToast(win, /Error renaming/, 15));
                    await win.waitForTimeout(1500); // deliberate: the rename's attempts end while the file is still locked (no state to wait for)
                } finally {
                    holder.kill();
                }
                // Compared once the lock is gone (the check cannot read the file while it is held either: a read that fails is tried again)
                const changedFiles = () => { const after = snapshot(); return Object.keys(before).filter(key => before[key] !== after[key]); };
                await checkEventually(`${format}: locked: nothing changed on disk`, changedFiles, changed => changed.length === 0, { timeout: 10000 });
                await clearToasts(win);
                await renameRow(win, tree, 'Shop.Worker', 'Shop.Service');
                check(`${format}: free again: the rename goes through`, await until(() => existsSync(file('src/Shop.Worker/Shop.Service.csproj'))) && /Shop\.Service\.csproj/.test(readFileSync(solution, 'utf8')));
            });
        }
    } finally {
        await app.close();
    }
}
