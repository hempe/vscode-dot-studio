// check-netcoredbg-exec.mjs as steps of S-debug-console-open-vsx (docs/troubleshooting.md, GitHub issue #192): the Open VSX C# extension
// for macOS stores its debugger, .debugger/netcoredbg/netcoredbg, without the execute permission, so F5 started nothing. The extension says
// why at the activation and offers Fix It, which makes that one file executable; F5 then starts the app.
// The step works on a copy of the installed extension in a VS Code of its own (never on the installed one; the tour's own VS Code has the
// extension linked, so its permission cannot be taken away there): where the installed netcoredbg is executable (Linux) the copy's
// permission is taken away to stand for the macOS .vsix; on macOS the copy is as installed. Not on Windows (no execute permission there).
// No lib.mjs at the top level (list-ids.mjs).
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, recorded } from '../steps-lib.mjs';
import { runOutside } from './p8.mjs';

const executable = file => (statSync(file).mode & 0o111) !== 0;
const mode = file => (statSync(file).mode & 0o777).toString(8);

/** The step (Linux and macOS) */
export function netcoredbgExecStep(id) {
    return {
        id, title: '#192: netcoredbg without the execute permission (a copy of the extension, in a VS Code of its own): the message, Fix It, F5 starts the app',
        budget: 480, only: ['linux', 'macos'],
        tour: {
            do: 'Start VS Code with a copy of the Open VSX C# extension whose netcoredbg is not executable; click **Fix It**; press **F5**.',
            expect: 'At the activation: "... (netcoredbg) is not executable", naming the file, with Fix It and Learn More; Fix It makes only that file executable and says so; F5 starts the app.',
            doc: 'docs/troubleshooting.md',
        },
        run: async ctx => {
            const { L } = ctx;
            const framework = L.appFramework();
            // straight in the temp folder, not in the chain's work folder: on macOS VS Code's IPC socket in <work>/profile was 115
            // characters there, more than the 103 it allows (run 51839554126); launch() hands the folder to run-check.mjs for clean-up
            const work = mkdtempSync(join(L.tempRoot, 'shinobi-pw-'));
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
            const build = await runOutside('dotnet', ['build', 'Demo.slnx'], { cwd: folder, seconds: 240 });
            if (build.code !== 0) throw new Error(`dotnet build failed: ${build.out.slice(-1000)}`);

            // the installed extension, copied (launch() links the runtime extension next to it and leaves the copy alone)
            const installed = join(L.extensionsHome, '.vscode-oss', 'extensions');
            const name = existsSync(installed) ? readdirSync(installed).filter(n => n.startsWith('muhammad-sammy.csharp-')).sort().pop() : undefined;
            if (!name) throw new Error(`no muhammad-sammy.csharp in ${installed} (node ci-install-csharp.mjs open-vsx)`);
            const installedDebugger = join(installed, name, '.debugger', 'netcoredbg', 'netcoredbg');
            ctx.state.netcoredbgInstalled = { executable: executable(installedDebugger), mode: mode(installedDebugger) };
            mkdirSync(join(work, 'extensions'), { recursive: true });
            cpSync(join(installed, name), join(work, 'extensions', name), { recursive: true });
            const netcoredbg = join(work, 'extensions', name, '.debugger', 'netcoredbg', 'netcoredbg');
            if (executable(netcoredbg)) chmodSync(netcoredbg, 0o644);

            const { app, win } = await L.launch({ work, folder }, { csharp: 'open-vsx' });
            try {
                const toast = await L.waitForToast(win, /netcoredbg\) is not executable/, 90);
                ctx.record('the-activation-says-f5-cannot-start', !!toast, json(await L.toasts(win)));
                ctx.record('the-message-names-the-file', !!toast && (await toast.innerText()).replace(/\s+/g, '').includes(netcoredbg.replace(/\s+/g, '')), toast ? await toast.innerText() : '');
                ctx.record('it-offers-fix-it-and-learn', !!toast && await toast.getByRole('button', { name: 'Fix It' }).count() === 1
                    && await toast.getByRole('button', { name: 'Learn More' }).count() === 1);
                if (!toast) throw new Error('no message about netcoredbg');

                await toast.getByRole('button', { name: 'Fix It' }).click();
                ctx.record('fix-it-makes-netcoredbg-executable', await ctx.waitFor(() => executable(netcoredbg), 30), mode(netcoredbg));
                const fixedToast = await L.waitForToast(win, /debugger is executable now/, 30);
                ctx.record('and-says-so', !!fixedToast, json(await L.toasts(win)));
                ctx.state.netcoredbgFixedText = fixedToast ? await fixedToast.innerText() : '';
                ctx.record('only-that-file-the-other-files',
                    readdirSync(join(work, 'extensions', name, '.debugger', 'netcoredbg')).filter(n => n !== 'netcoredbg')
                        .every(n => mode(join(work, 'extensions', name, '.debugger', 'netcoredbg', n)) === mode(join(installed, name, '.debugger', 'netcoredbg', n))));

                // F5 now starts the app under netcoredbg
                await L.runCommand(win, 'Debug: Start Debugging');
                const started = await ctx.waitFor(() => { try { return readFileSync(join(project, 'started.txt'), 'utf8') === 'started'; } catch { return false; } }, 180, 1000);
                ctx.record('f5-starts-the-app-under-netcoredbg', started, json(await L.toasts(win)));
                // macOS: after Fix It F5 still started nothing on GitHub's runners, the second cause is not found yet (docs/troubleshooting.md)
                if (process.platform === 'darwin') ctx.knownIssue('f5-starts-the-app-under-netcoredbg', 192, 'macOS: F5 starts no netcoredbg session even after Fix It');
                ctx.record('no-second-message-about-netcoredbg-at', !(await L.toasts(win)).some(t => /netcoredbg\) is not executable/.test(t)));
            } finally {
                await app.close();
            }
        },
        expect: recorded(['the-activation-says-f5-cannot-start', 'the-message-names-the-file', 'it-offers-fix-it-and-learn', 'fix-it-makes-netcoredbg-executable', 'and-says-so',
            'only-that-file-the-other-files', 'f5-starts-the-app-under-netcoredbg', 'no-second-message-about-netcoredbg-at']),
    };
}

/** The macOS part (#192 on that system): the installed file lacks the permission; the message after Fix It does not promise that F5 works */
export function netcoredbgMacStep(id) {
    return {
        id, title: '#192 on macOS: the installed netcoredbg lacks the execute permission; after Fix It the message says F5 may still start nothing', budget: 30, only: ['macos'],
        tour: { do: '(the step before, on macOS)', expect: 'The message names Microsoft\'s C# extension and does not say "Start debugging again".', doc: 'docs/troubleshooting.md' },
        run: async ctx => {
            const installed = ctx.state.netcoredbgInstalled;
            ctx.record('macos-the-installed-netcoredbg-lacks-the', !!installed && !installed.executable, `mode ${installed?.mode}`);
            const text = ctx.state.netcoredbgFixedText ?? '';
            ctx.record('macos-it-says-f5-may-still', /may still start nothing/.test(text) && text.includes('ms-dotnettools.csharp') && !/Start debugging again/.test(text), text);
        },
        expect: recorded(['macos-the-installed-netcoredbg-lacks-the', 'macos-it-says-f5-may-still']),
    };
}
