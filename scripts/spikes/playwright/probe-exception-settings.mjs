// Probe (not a check, not in CI): what the coreclr debugger of each C# extension supports for exception breakpoints (1.7 roadmap
// item "Exception settings", docs/superpowers/plans/2026-12-17-exception-settings-probe.md).
// Builds probe-exception-app (a console app that throws and catches InvalidOperationException, a custom exception, a FormatException
// inside a library without symbols, a NotSupportedException caught by the library, then an unhandled ArgumentNullException) into a
// copy in /tmp, starts VS Code with probe-exception-ext as the development extension (no Shinobi), which runs the app under the debugger
// once per scenario (its own setExceptionBreakpoints at the entry stop) and logs the DAP traffic.
//   PROBE_DEBUGGER=ms       Microsoft's VS Code (CODE_EXECUTABLE) with ms-dotnettools.csharp (vsdbg) from MS_CSHARP_DIR
//   PROBE_DEBUGGER=open-vsx Code - OSS with muhammad-sammy.csharp (netcoredbg) from ~/.vscode-oss/extensions
// Output: $work/out/results.json, dap.jsonl, breakpoints.png (the path is printed). Run it in its own Xvfb display, e.g.
//   unset WAYLAND_DISPLAY; xvfb-run -n 97 -s '-screen 0 1600x1000x24' node probe-exception-settings.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { launch, tempRoot } from './lib.mjs';

const debuggerKind = process.env.PROBE_DEBUGGER ?? 'open-vsx';
const work = mkdtempSync(join(tempRoot, 'probe-exception-'));
const folder = join(work, 'ws');
cpSync(join(import.meta.dirname, 'probe-exception-app'), folder, { recursive: true });
execFileSync('dotnet', ['build', 'App/App.csproj', '-c', 'Debug', '-v', 'q', '-nologo'], { cwd: folder, stdio: 'inherit' });
const program = join(folder, 'App/bin/Debug/net10.0/App.dll');
const out = join(work, 'out');
mkdirSync(out, { recursive: true });
mkdirSync(join(work, 'extensions'), { recursive: true });

const sources = debuggerKind === 'ms'
    ? [process.env.MS_CSHARP_DIR ?? '/tmp/cae-ext/ms']
    : [join(homedir(), '.vscode-oss/extensions')];
for (const dir of sources) {
    for (const name of readdirSync(dir)) {
        const wanted = debuggerKind === 'ms' ? /^ms-dotnettools\.(csharp|vscode-dotnet-runtime)-/ : /^(muhammad-sammy\.csharp|ms-dotnettools\.vscode-dotnet-runtime)-/;
        if (wanted.test(name) && !existsSync(join(work, 'extensions', name))) symlinkSync(join(dir, name), join(work, 'extensions', name));
    }
}
console.log(`work: ${work}\nextensions: ${readdirSync(join(work, 'extensions')).join(', ')}`);

process.env.PROBE_OUT = out;
process.env.PROBE_PROGRAM = program;
const { app, win } = await launch({ work, folder }, { extensionPath: join(import.meta.dirname, 'probe-exception-ext'), args: ['--password-store=basic'] });
try {
    const deadline = Date.now() + 25 * 60_000;
    while (!existsSync(join(out, 'done')) && Date.now() < deadline) await win.waitForTimeout(2000);
    // The Breakpoints section of Run and Debug, with the filters the last session announced
    await win.keyboard.press('Control+Shift+D');
    await win.waitForTimeout(2000);
    await win.screenshot({ path: join(out, 'breakpoints.png') });
    const filters = await win.locator('.debug-breakpoints .monaco-list-row').allInnerTexts().catch(() => []);
    console.log(`Breakpoints rows: ${JSON.stringify(filters)}`);
    // The context menu of each exception filter row (Edit Condition... only where the filter says supportsCondition)
    for (const label of filters) {
        const row = win.locator('.debug-breakpoints .monaco-list-row', { hasText: label }).first();
        await row.click({ button: 'right' }).catch(() => {});
        await win.waitForTimeout(800);
        const items = await win.locator('.monaco-menu .action-label:visible').allInnerTexts().catch(() => []);
        console.log(`Menu of "${label}": ${JSON.stringify(items.filter(Boolean))}`);
        await win.screenshot({ path: join(out, `menu-${label.replace(/\W+/g, '-')}.png`) });
        await win.keyboard.press('Escape');
        await win.waitForTimeout(300);
    }
    const results = existsSync(join(out, 'results.json')) ? JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')) : [];
    for (const r of results) {
        if (!r.name) { console.log(JSON.stringify(r)); continue; }
        console.log(`\n== ${r.name} (${r.end}) launch=${JSON.stringify(r.launch)}`);
        if (r.capabilities) console.log(`   filters: ${JSON.stringify(r.capabilities.exceptionBreakpointFilters)} exceptionOptions=${r.capabilities.supportsExceptionOptions} filterOptions=${r.capabilities.supportsExceptionFilterOptions} exceptionInfo=${r.capabilities.supportsExceptionInfoRequest}`);
        console.log(`   vscode sent: ${JSON.stringify(r.vscodeSent)}`);
        if (r.sent) console.log(`   we sent: ${JSON.stringify(r.sent)} -> ${JSON.stringify(r.response)}`);
        for (const s of r.stops) console.log(`   stop ${s.reason}: ${s.exceptionInfo?.exceptionId ?? s.exceptionInfo ?? ''} [${s.exceptionInfo?.breakMode ?? ''}] at ${s.frame}`);
    }
} finally {
    await app.close();
}
