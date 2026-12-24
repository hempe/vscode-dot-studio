// docs/troubleshooting.md, GitHub issue #192: the Open VSX C# extension (muhammad-sammy.csharp) for macOS stores its debugger,
// .debugger/netcoredbg/netcoredbg, without the execute permission (11.10.5: -rw-r--r-- in the darwin-arm64 and darwin-x64 .vsix files;
// the Linux ones have -rwxr-xr-x), so F5 started nothing. The extension says why at the activation and offers Fix It, which makes that
// one file executable; F5 then starts the app.
// The check works on a copy of the installed extension in its own extensions folder (never on the installed one): where the installed
// netcoredbg is executable (Linux) the copy's permission is taken away to stand for the macOS .vsix; on macOS the copy is as installed,
// and the check says whether the installed file lacked the permission (the bug of #192 on that system). Not on Windows (no execute
// permission there).
import { execSync } from 'node:child_process';
import { cpSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, check, part, runCommand, screenshotFailure, toasts, waitForToast, appFramework } from './lib.mjs';
import { extensionsHome } from './lib/launch.mjs';

if (process.platform === 'win32') {
    console.log('SKIP  Windows has no execute permission');
    process.exit(0);
}

const framework = process.env.PW_TFM ? appFramework() : 'net8.0';

const executable = file => (statSync(file).mode & 0o111) !== 0;
const until = async (fn, seconds) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        if (await fn().catch(() => false)) return true;
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    return false;
};

await part('netcoredbg without the execute permission', async () => {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Hello');
    const project = join(folder, 'Hello');
    mkdirSync(project, { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, 'Demo.slnx'), '<Solution>\n  <Project Path="Hello/Hello.csproj" />\n</Solution>\n');
    writeFileSync(join(project, 'Hello.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${framework}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n`);
    writeFileSync(join(project, 'Program.cs'), 'File.WriteAllText("started.txt", "started");\nConsole.WriteLine("HELLO-STARTED");\n');
    writeFileSync(join(folder, '.vscode', 'launch.json'), JSON.stringify({
        version: '0.2.0',
        configurations: [{
            name: 'Hello', type: 'coreclr', request: 'launch',
            program: `\${workspaceFolder}/Hello/bin/Debug/${framework}/Hello.dll`, cwd: '${workspaceFolder}/Hello', console: 'internalConsole',
        }],
    }, null, 2));
    execSync('dotnet build Demo.slnx', { cwd: folder, stdio: 'ignore' });

    // The installed extension, copied (launch() links the runtime extension next to it and leaves the copy alone)
    const installed = join(extensionsHome, '.vscode-oss', 'extensions');
    const name = existsSync(installed) ? readdirSync(installed).filter(n => n.startsWith('muhammad-sammy.csharp-')).sort().pop() : undefined;
    if (!name) throw new Error(`no muhammad-sammy.csharp in ${installed} (node ci-install-csharp.mjs open-vsx)`);
    const installedDebugger = join(installed, name, '.debugger', 'netcoredbg', 'netcoredbg');
    const installedExecutable = executable(installedDebugger);
    console.log(`      ${name}: the installed netcoredbg is ${installedExecutable ? '' : 'NOT '}executable (mode ${(statSync(installedDebugger).mode & 0o777).toString(8)})`);
    if (process.platform === 'darwin') {
        check('macOS: the installed netcoredbg lacks the execute permission (#192; passes the other way once the .vsix is fixed upstream)', !installedExecutable,
            `mode ${(statSync(installedDebugger).mode & 0o777).toString(8)}`);
    }
    mkdirSync(join(work, 'extensions'), { recursive: true });
    cpSync(join(installed, name), join(work, 'extensions', name), { recursive: true });
    const netcoredbg = join(work, 'extensions', name, '.debugger', 'netcoredbg', 'netcoredbg');
    if (executable(netcoredbg)) chmodSync(netcoredbg, 0o644);

    const { app, win } = await launch({ work, folder }, { csharp: 'open-vsx' });
    try {
        const toast = await waitForToast(win, /netcoredbg\) is not executable/, 90);
        if (!toast) await screenshotFailure(win);
        check('the activation says F5 cannot start because netcoredbg is not executable', !!toast, JSON.stringify(await toasts(win)));
        check('the message names the file', !!toast && (await toast.innerText()).replace(/\s+/g, '').includes(netcoredbg.replace(/\s+/g, '')), toast ? await toast.innerText() : '');
        check('it offers Fix It and Learn More', !!toast && await toast.getByRole('button', { name: 'Fix It' }).count() === 1
            && await toast.getByRole('button', { name: 'Learn More' }).count() === 1);
        if (!toast) return;

        await toast.getByRole('button', { name: 'Fix It' }).click();
        check('Fix It makes netcoredbg executable', await until(async () => executable(netcoredbg), 30), (statSync(netcoredbg).mode & 0o777).toString(8));
        check('and says so', !!await waitForToast(win, /debugger is executable now/, 30), JSON.stringify(await toasts(win)));
        check('only that file: the other files of its folder keep their permission',
            readdirSync(join(work, 'extensions', name, '.debugger', 'netcoredbg')).filter(n => n !== 'netcoredbg')
                .every(n => (statSync(join(work, 'extensions', name, '.debugger', 'netcoredbg', n)).mode & 0o777)
                    === (statSync(join(installed, name, '.debugger', 'netcoredbg', n)).mode & 0o777)));

        // F5 now starts the app under netcoredbg (on macOS: the arm64 build with its signature, once it may run)
        await runCommand(win, 'Debug: Start Debugging');
        const started = await until(async () => readFileSync(join(project, 'started.txt'), 'utf8') === 'started', 180);
        if (!started) await screenshotFailure(win);
        check('F5 starts the app under netcoredbg (it wrote started.txt)', started, JSON.stringify(await toasts(win)));
        check('no second message about netcoredbg at F5', !(await toasts(win)).some(t => /netcoredbg\) is not executable/.test(t)));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});
