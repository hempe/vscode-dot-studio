// TEMPORARY diagnosis of check-attach-non-ascii.mjs on Windows (empty picker in run 49654664755): runs the product's PowerShell
// process list directly (timing, output) and Attach to Process several times, printing what each attempt showed and the extension log.
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { prepareWorkspace, tempRoot, launch, openSolutionExplorer, settle, runCommand, toasts } from './lib.mjs';

const SCRIPT = '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-CimInstance Win32_Process | ' +
    'Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine | ConvertTo-Json -Compress)))';
const direct = label => new Promise(resolve => {
    const t0 = Date.now();
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { timeout: 60000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
        let parsed = 'n/a';
        try { const j = JSON.parse(Buffer.from(stdout.trim(), 'base64').toString('utf8')); parsed = Array.isArray(j) ? `${j.length} items` : typeof j; } catch (e) { parsed = `parse error ${e.message}`; }
        console.log(`DIAG direct ${label}: ${Date.now() - t0} ms, error ${error ? `${error.code}/${error.signal}/${error.killed}` : 'none'}, stdout ${stdout.length} chars ${JSON.stringify(stdout.slice(0, 80))} ... ${JSON.stringify(stdout.slice(-40))}, stderr ${JSON.stringify(stderr.slice(0, 600))}, parsed ${parsed}`);
        resolve();
    });
});

const folderName = 'Prüfung-测试';
const base = prepareWorkspace({});
const ws = { work: base.work, folder: join(base.work, folderName, 'Contoso') };
mkdirSync(join(base.work, folderName));
renameSync(base.folder, ws.folder);
const project = join(ws.folder, 'src', 'Shop.Web');
await promisify(execFile)('dotnet', ['build', join(project, 'Shop.Web.csproj')], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const out = join(project, 'bin', 'Debug', 'net10.0');
const apphost = join(out, process.platform === 'win32' ? 'Shop.Web.exe' : 'Shop.Web');
const started = [];
const start = (file, args) => { const c = spawn(file, args, { cwd: tempRoot, env: { ...process.env, ASPNETCORE_URLS: 'http://127.0.0.1:0' }, stdio: 'ignore', detached: process.platform !== 'win32' }); started.push(c); return c; };
start(apphost, []);
start('dotnet', [join(out, 'Shop.Web.dll')]);
const walk = dir => existsSync(dir) ? readdirSync(dir).flatMap(n => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; }) : [];
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    // the first PowerShell process list on this runner, while VS Code, Roslyn and the build of the solution's tree start
    if (process.platform === 'win32') { await direct('cold during VS Code start'); await direct('second during VS Code start'); }
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    for (let attempt = 0; attempt < 6; attempt++) {
        const t0 = Date.now();
        if (process.platform === 'win32' && attempt % 2 === 1) await direct(`with VS Code ${attempt}`);
        await runCommand(win, '.NET: Attach to Process...');
        let seen = 'nothing';
        for (let i = 0; i < 120; i++) {
            const rows = await win.locator('.quick-input-widget .quick-input-list .monaco-list-row').count().catch(() => 0);
            const pick = await win.locator('.quick-input-widget').isVisible().catch(() => false);
            const t = await toasts(win);
            if (pick && rows > 0) { seen = `picker with ${rows} rows: ${JSON.stringify((await win.locator('.quick-input-widget .quick-input-list .monaco-list-row').allInnerTexts()).map(s => s.replace(/\s+/g, ' ').slice(0, 60)))}`; break; }
            if (t.length) { seen = `toasts ${JSON.stringify(t)}`; break; }
            await win.waitForTimeout(500);
        }
        console.log(`DIAG attempt ${attempt}: after ${Date.now() - t0} ms ${seen}`);
        await win.keyboard.press('Escape');
        await win.keyboard.press('Escape');
        for (const close of await win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
        await win.waitForTimeout(1000);
    }
} finally {
    for (const f of walk(join(ws.work, 'profile/logs')).filter(f => /Shinobi|shinobi/.test(f) && f.endsWith('.log'))) {
        console.log(`DIAG log ${f}:\n${readFileSync(f, 'utf8').split(/\r?\n/).filter(l => /Attach|process/i.test(l)).join('\n')}`);
    }
    await app.close();
    for (const c of started) { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F']); else try { process.kill(-c.pid); } catch { c.kill(); } }
}
