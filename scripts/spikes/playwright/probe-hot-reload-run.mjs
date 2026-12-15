// Probe for roadmap 1.4 item 2 (Hot Reload while debugging), see docs/superpowers/plans/2026-12-15-hot-reload-debug-probe.md.
// Not a check (CI runs check-*.mjs only). Runs the probe extension (probe-hot-reload-ext) in a real editor with one C# extension:
//   node probe-hot-reload-run.mjs vsdbg       VS Code (CODE_EXECUTABLE, a Microsoft build: vsdbg runs only there) + ms-dotnettools.csharp
//   node probe-hot-reload-run.mjs netcoredbg  VSCodium (VSCODIUM_EXECUTABLE) + muhammad-sammy.csharp (netcoredbg)
// CSHARP_EXT: the folder of the C# extension (and its vscode-dotnet-runtime next to it); default: found in ~/.vscode-oss/extensions
// (netcoredbg) or /tmp/hr-probe/ms-ext (vsdbg, installed with `code --install-extension ms-dotnettools.csharp --extensions-dir ...`).
// HR_PROBE_SCENARIOS=S1,S2,S3,S4,S5 picks scenarios (see the extension). Only under Xvfb:
//   unset WAYLAND_DISPLAY; ~/.heavy.sh xvfb-run -n 98 -s '-screen 0 1600x1000x24' node probe-hot-reload-run.mjs vsdbg
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const backend = process.argv[2];
if (!['vsdbg', 'netcoredbg'].includes(backend)) { console.error('usage: node probe-hot-reload-run.mjs vsdbg|netcoredbg'); process.exit(1); }
if (!process.env.DISPLAY || process.env.DISPLAY.startsWith(':0')) { console.error('run under xvfb-run, not on the desktop display'); process.exit(1); }

const here = import.meta.dirname;
const root = '/tmp/hr-probe';
const work = join(root, `${backend}-${Date.now()}`);
const ws = join(work, 'ws');
const out = join(work, 'probe.jsonl');
mkdirSync(work, { recursive: true });

// ---- workspace: a copy of the sample with a /probe endpoint whose method the probe edits
cpSync(resolve(here, '../../screenshots/sample'), ws, { recursive: true, filter: s => !/[/\\](bin|obj)$/.test(s) });
const program = join(ws, 'src/Shop.Web/Program.cs');
writeFileSync(program, readFileSync(program, 'utf8').replace('app.Run();', 'app.MapGet("/probe", () => Shop.Web.ProbeEndpoint.Value());\n\napp.Run();'));
writeFileSync(join(ws, 'src/Shop.Web/ProbeEndpoint.cs'), 'namespace Shop.Web;\n\npublic class ProbeEndpoint\n{\n    public static string Value()\n    {\n        var a = 1;\n        var b = a + 1;\n        return $"v1:{b}";\n    }\n}\n');
execFileSync('dotnet', ['build', join(ws, 'src/Shop.Web/Shop.Web.csproj'), '-v:q', '-nologo'], { stdio: 'inherit' });

// ---- extensions: the C# extension and the .NET runtime extension linked into a folder of this run
const extensions = join(work, 'extensions');
mkdirSync(extensions);
const source = backend === 'vsdbg'
    ? { root: join(root, 'ms-ext'), prefixes: ['ms-dotnettools.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-'] }
    : { root: join(homedir(), '.vscode-oss/extensions'), prefixes: ['muhammad-sammy.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-'] };
for (const prefix of source.prefixes) {
    const found = readdirSync(source.root).filter(n => n.startsWith(prefix)).sort().pop();
    if (!found) { console.error(`${prefix}* not found in ${source.root}`); process.exit(1); }
    symlinkSync(join(source.root, found), join(extensions, found));
}

// ---- the editor: its own profile; VSCodium portable (keeps argv.json out of the home folder), as check-vscodium.mjs does
const exe = backend === 'vsdbg'
    ? process.env.CODE_EXECUTABLE ?? join(root, 'vscode/code')
    : process.env.VSCODIUM_EXECUTABLE ?? '/tmp/vscodium-1.143.17232/codium';
const portable = join(work, 'portable');
const profile = backend === 'vsdbg' ? join(work, 'profile') : join(portable, 'user-data');
mkdirSync(join(profile, 'User'), { recursive: true });
writeFileSync(join(profile, 'User/settings.json'), JSON.stringify({
    'window.dialogStyle': 'custom',
    'window.menuStyle': 'custom',
    'workbench.startupEditor': 'none',
    'chat.disableAIFeatures': true,
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'update.mode': 'none',
    'update.showReleaseNotes': false,
    'extensions.autoUpdate': false,
    'extensions.autoCheckUpdates': false,
    'debug.openDebug': 'neverOpen',
    'telemetry.telemetryLevel': 'off',
}, null, 2));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VSCODE_|^ELECTRON_RUN_AS_NODE$/.test(k)));
Object.assign(env, {
    WAYLAND_DISPLAY: '', DBUS_SESSION_BUS_ADDRESS: 'disabled:',
    HR_PROBE_OUT: out, HR_PROBE_WS: ws, HR_PROBE_SCENARIOS: process.env.HR_PROBE_SCENARIOS ?? 'S1,S2,S3,S4,S5',
    ...(backend === 'netcoredbg' ? { VSCODE_PORTABLE: portable } : {}),
});
console.log(`backend ${backend}, editor ${exe}, work ${work}`);
const app = await electron.launch({
    executablePath: exe,
    args: ['--disable-gpu', '--no-sandbox', '--password-store=basic', `--user-data-dir=${profile}`, `--extensions-dir=${extensions}`,
        `--extensionDevelopmentPath=${join(here, 'probe-hot-reload-ext')}`, '--disable-workspace-trust', '--new-window', ws],
    env,
    timeout: 60000,
});
const win = await app.firstWindow();
const readLog = () => existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const deadline = Date.now() + 25 * 60_000;
let last = 0;
while (Date.now() < deadline) {
    const entries = readLog();
    for (const e of entries.slice(last)) {
        if (['scenario', 'request', 'attach', 'edit', 'restart-seen', 'restart-ready', 'reattach-done', 'scenario-error', 'fatal', 'start', 'app-ready', 'detached'].includes(e.kind)
            || (e.kind === 'watch' && /hot reload|applied|cannot|won't|restart|error|succeeded|fail|change|start|build/i.test(e.line))
            || e.kind === 'dap-response' || (e.kind === 'dap-event' && e.event !== 'stopped')) {
            console.log(JSON.stringify(e));
        }
    }
    last = entries.length;
    if (entries.some(e => e.kind === 'done' || e.kind === 'fatal')) break;
    await new Promise(r => setTimeout(r, 1000));
}
await win.screenshot({ path: join(work, 'last.png') }).catch(() => {});
await app.close().catch(() => {});
// anything of this run still alive (dotnet watch, the app, a debugger)
for (const pid of readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
    let cmd = '';
    try { cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { continue; }
    if (cmd.includes(work) && Number(pid) !== process.pid) { try { process.kill(Number(pid), 'SIGKILL'); console.log(`killed ${pid} ${cmd.split('\0').slice(0, 3).join(' ')}`); } catch { /* gone */ } }
}
console.log(`log: ${out}`);
