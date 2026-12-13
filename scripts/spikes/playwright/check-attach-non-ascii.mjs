// docs/roadmap.md A5-12, Attach to Process with a solution under a folder with non-ASCII characters ("Prüfung-测试"): Shop.Worker built
// and started twice, as its apphost (Shop.Worker.exe on Windows) and as `dotnet Shop.Worker.dll`; .NET: Attach to Process... lists both
// with their pid, as Shop.Worker of the solution, and their command line with the folder's name intact. On Windows the list comes from
// Windows PowerShell 5.1 (Get-CimInstance ... | ConvertTo-Json), whose redirected output is in the console's code page unless told
// otherwise: read as UTF-8, "ü" and "测试" arrive broken, the apphost's path no longer exists and the process is not listed.
// Needs the C# extension (Attach to Process asks for its debugger first); the attach itself is not tried.
import { execFile, spawn } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part, runCommand, quickItems, toasts } from './lib.mjs';

const folderName = 'Prüfung-测试';
const base = prepareWorkspace({});
const ws = { work: base.work, folder: join(base.work, folderName, 'Contoso') };
cpSync(base.folder, ws.folder, { recursive: true });
rmSync(base.folder, { recursive: true, force: true });

const project = join(ws.folder, 'src', 'Shop.Worker');
const build = await promisify(execFile)('dotnet', ['build', join(project, 'Shop.Worker.csproj')], { cwd: ws.folder, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .then(r => ({ ok: true, output: r.stdout }), e => ({ ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` }));
check('Shop.Worker builds under the non-ASCII folder', build.ok, build.output.slice(-1500));
const out = join(project, 'bin', 'Debug', 'net10.0');
const apphost = join(out, process.platform === 'win32' ? 'Shop.Worker.exe' : 'Shop.Worker');
check('its apphost is there', existsSync(apphost), apphost);

const started = [];
const start = (file, args) => {
    const child = spawn(file, args, { cwd: out, env: { ...process.env, DOTNET_ENVIRONMENT: 'Development' }, stdio: 'ignore', detached: process.platform !== 'win32' });
    started.push(child);
    return child;
};
const stopAll = () => {
    for (const child of started) {
        if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
        else try { process.kill(-child.pid); } catch { child.kill(); }
    }
};

const viaApphost = start(apphost, []);
const viaDotnet = start('dotnet', [join(out, 'Shop.Worker.dll')]);
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('attach to process lists both', async () => {
        await runCommand(win, '.NET: Attach to Process...');
        let items = [];
        for (let i = 0; i < 60 && items.length === 0; i++) {
            await win.waitForTimeout(500);
            items = (await quickItems(win)).filter(item => / \(pid \d+\)/.test(item));
        }
        if (items.length === 0) console.log('no picker; notifications:', JSON.stringify(await toasts(win)));
        console.log('picker:', JSON.stringify(items, null, 1));
        for (const [how, child] of [['the apphost', viaApphost], ['dotnet Shop.Worker.dll', viaDotnet]]) {
            const item = items.find(entry => entry.includes(`(pid ${child.pid})`));
            check(`${how} (pid ${child.pid}) is listed`, !!item, JSON.stringify(items));
            check(`${how}: as Shop.Worker of the solution`, !!item && /^Shop\.Worker \(pid \d+\).* Shop\.Worker /.test(item), item ?? '');
            check(`${how}: its command line shows "${folderName}" intact`, !!item && item.includes(folderName), item ?? '');
        }
        await win.keyboard.press('Escape');
    });
} finally {
    await app.close();
    stopAll();
}
