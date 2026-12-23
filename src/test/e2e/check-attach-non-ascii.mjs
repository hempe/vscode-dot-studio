// docs/roadmap.md A5-12, Attach to Process with a solution under a folder with non-ASCII characters ("Prüfung-测试"): Shop.Web built
// and started twice, as its apphost (Shop.Web.exe on Windows) and as `dotnet Shop.Web.dll`; .NET: Attach to Process... lists both
// with their pid, as Shop.Web of the solution, and their command line with the folder's name intact. On Windows the list comes from
// Windows PowerShell 5.1 (Get-CimInstance ... | ConvertTo-Json), whose redirected output is in the console's code page unless told
// otherwise: read as UTF-8, "ü" and "测试" arrive broken, the apphost's path no longer exists and the process is not listed.
// Shop.Web, not Shop.Worker: the sample's worker stops at once (its price calculation throws, on purpose for the debugger), and the
// web app listens on a free port (ASPNETCORE_URLS ...:0), so the two copies do not fight over one.
// Needs the C# extension (Attach to Process asks for its debugger first); the attach itself is not tried.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { prepareWorkspace, sampleFramework, tempRoot, launch, openSolutionExplorer, settle, check, part, runCommand, quickItems, toasts } from './lib.mjs';

const folderName = 'Prüfung-测试';
const base = prepareWorkspace({});
const ws = { work: base.work, folder: join(base.work, folderName, 'Contoso') };
// A move, not cpSync: on the Windows runner the copy into the non-ASCII folder was not there afterwards (cpSync is native since Node 22)
mkdirSync(join(base.work, folderName));
renameSync(base.folder, ws.folder);

const project = join(ws.folder, 'src', 'Shop.Web');
if (!existsSync(join(project, 'Shop.Web.csproj'))) console.log('the project is not there; the work folder has:', readdirSync(base.work), 'its non-ASCII folder:', readdirSync(join(base.work, folderName)));
// No working directory in the folder: on the Windows runner a spawn with a cwd of non-ASCII characters failed with ENOENT (the first CI run)
const build = await promisify(execFile)('dotnet', ['build', join(project, 'Shop.Web.csproj')], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .then(r => ({ ok: true, output: r.stdout }), e => ({ ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}${e.message}` }));
check('Shop.Web builds under the non-ASCII folder', build.ok, build.output.slice(-1500));
const out = join(project, 'bin', 'Debug', sampleFramework());
const apphost = join(out, process.platform === 'win32' ? 'Shop.Web.exe' : 'Shop.Web');
check('its apphost is there', existsSync(apphost), apphost);

const started = [];
const start = (file, args) => {
    const child = spawn(file, args, { cwd: tempRoot, env: { ...process.env, DOTNET_ENVIRONMENT: 'Development', ASPNETCORE_URLS: 'http://127.0.0.1:0' }, stdio: 'ignore', detached: process.platform !== 'win32' });
    started.push(child);
    return child;
};
const stopAll = () => {
    for (const child of started) {
        if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
        else try { process.kill(-child.pid); } catch { child.kill(); }
    }
};

const walk = dir => existsSync(dir) ? readdirSync(dir).flatMap(name => statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]) : [];

const viaApphost = start(apphost, []);
const viaDotnet = start('dotnet', [join(out, 'Shop.Web.dll')]);
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('attach to process lists both', async () => {
        await runCommand(win, '.NET: Attach to Process...');
        // Up to 90 s for the picker (PowerShell's process list takes a few seconds on Windows), watching the notifications meanwhile:
        // a message saying why there is no picker goes away after some seconds (run 49654664755 waited 15 minutes, then saw none)
        let items = [];
        const messages = new Set();
        for (const end = Date.now() + 90000; items.length === 0 && Date.now() < end;) {
            await win.waitForTimeout(500);
            for (const text of await toasts(win)) messages.add(text);
            if (await win.locator('.quick-input-widget').isVisible().catch(() => false)) items = (await quickItems(win)).filter(item => / \(pid \d+\)/.test(item));
        }
        console.log('still running:', JSON.stringify(started.map(child => ({ pid: child.pid, exit: child.exitCode }))));
        if (items.length === 0) {
            console.log('no picker; notifications:', JSON.stringify([...messages]));
            for (const file of walk(join(ws.work, 'profile', 'logs')).filter(f => /shinobi/i.test(f) && f.endsWith('.log'))) {
                console.log(`${file}:`, readFileSync(file, 'utf8').split(/\r?\n/).filter(line => /AttachToProcess/.test(line)).join('\n'));
            }
        }
        console.log('picker:', JSON.stringify(items, null, 1));
        for (const [how, child] of [['the apphost', viaApphost], ['dotnet Shop.Web.dll', viaDotnet]]) {
            const item = items.find(entry => entry.includes(`(pid ${child.pid})`));
            check(`${how} (pid ${child.pid}) is listed`, !!item, JSON.stringify(items));
            check(`${how}: as Shop.Web of the solution`, !!item && /^Shop\.Web \(pid \d+\).* Shop\.Web /.test(item), item ?? '');
            check(`${how}: its command line shows "${folderName}" intact`, !!item && item.includes(folderName), item ?? '');
        }
        await win.keyboard.press('Escape');
    });
} finally {
    await app.close();
    stopAll();
}
