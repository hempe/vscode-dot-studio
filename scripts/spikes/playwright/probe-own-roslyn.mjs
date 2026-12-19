// PROBE (probe/own-roslyn-ls): VS Code with this extension and NO C# extension, our own Roslyn language server started by the probe
// (SHINOBI_PROBE_ROSLYN_DIR), the language-feature battery (src/probes/ownRoslyn/battery.ts) run in the extension host; or, with
// PROBE_BACKEND=open-vsx, the same battery against the Open VSX C# extension for comparison. Measures the server's memory from /proc.
// Usage (own display): PW_DISPLAY=90 PROBE_WS=<copy of Contoso> PROBE_OUT=<folder> SHINOBI_PROBE_ROSLYN_DIR=<server folder> ./run.sh probe-own-roslyn.mjs
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './lib.mjs';

const backend = process.env.PROBE_BACKEND ?? 'own';
const folder = process.env.PROBE_WS;
const out = process.env.PROBE_OUT;
mkdirSync(out, { recursive: true });
const work = join(out, `run-${backend}`);
mkdirSync(work, { recursive: true });
const battery = join(out, `battery-${backend}.json`);
for (const f of [battery, `${battery}.done`]) if (existsSync(f)) execSync(`rm -f '${f}'`);

const env = { SHINOBI_PROBE_BATTERY: battery };
if (backend !== 'own') env.SHINOBI_PROBE_ROSLYN_DIR = '';
const display = process.env.DISPLAY;

/** Language server processes of this display (their environment has our DISPLAY) with their resident memory in MB */
function servers() {
    const found = [];
    for (const pid of readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
        try {
            const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ');
            if (!/LanguageServer|BuildHost|rzls/.test(cmd)) continue;
            const environ = readFileSync(`/proc/${pid}/environ`, 'utf8');
            if (!environ.split('\0').includes(`DISPLAY=${display}`)) continue;
            const rss = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1] ?? 0) / 1024;
            found.push({ pid: Number(pid), rssMb: Math.round(rss), cmd: (/(Microsoft.CodeAnalysis.LanguageServer|BuildHost|rzls)/.exec(cmd)?.[1] ?? '?') });
        } catch { /* gone */ }
    }
    return found;
}

const started = Date.now();
const { app, win } = await launch({ work, folder }, {
    csharp: backend === 'own' ? false : backend,
    args: ['--log=shinobi.dotnet-studio:debug'],
    env,
    userSettings: { 'editor.inlayHints.enabled': 'on', 'editor.semanticHighlighting.enabled': true },
});
const samples = [];
let peak = 0;
try {
    for (let i = 0; i < 600 && !existsSync(`${battery}.done`); i++) {
        await win.waitForTimeout(1000);
        const s = servers();
        const total = s.filter(p => /LanguageServer/.test(p.cmd)).reduce((a, p) => a + p.rssMb, 0);
        peak = Math.max(peak, total);
        if (i % 5 === 0) samples.push({ s: Math.round((Date.now() - started) / 1000), languageServerMb: total, processes: s.length });
    }
    console.log(`battery done after ${Math.round((Date.now() - started) / 1000)} s: ${readFileSync(`${battery}.done`, 'utf8') || 'ok'}`);
    const shot = async (name) => win.screenshot({ path: join(out, `${backend}-${name}.png`) });
    // The battery leaves the last file open; show a few for the eye (colours, inlay hints, squiggles)
    for (const [file, name] of [['src/Shop.Core/Pricing/PriceCalculator.cs', 'calculator'], ['src/Shop.Multi/Platform.cs', 'platform'], ['src/Shop.Web/Components/Counter.razor', 'counter'], ['src/Shop.Web/Pages/Index.cshtml', 'index']]) {
        await win.keyboard.press('Control+P');
        await win.waitForTimeout(500);
        await win.keyboard.type(file.split('/').pop());
        await win.waitForTimeout(800);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(3000);
        await shot(name);
    }
    const settled = servers();
    // A project file edit as the NuGet manager makes it: how does the server react (reloads, memory)?
    const beforeEdit = Date.now();
    execSync('dotnet add src/Shop.Core package Humanizer.Core --version 2.14.1', { cwd: folder, stdio: 'ignore' });
    const editSamples = [];
    for (let i = 0; i < 45; i++) {
        await win.waitForTimeout(1000);
        const s = servers();
        editSamples.push({ s: Math.round((Date.now() - beforeEdit) / 1000), languageServerMb: s.filter(p => /LanguageServer/.test(p.cmd)).reduce((a, p) => a + p.rssMb, 0), processes: s.length });
    }
    writeFileSync(join(out, `memory-${backend}.json`), JSON.stringify({ peakLanguageServerMb: peak, settled, samples, editSamples }, null, 1));
    console.log(`peak ${peak} MB, settled ${JSON.stringify(settled)}`);
    // the server's own logs (our probe passes --extensionLogDirectory below the extension's log folder; the C# extension its own)
    const logs = join(work, 'profile', 'logs');
    const collected = [];
    const walk = dir => readdirSync(dir).forEach(entry => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/roslyn|C#|own|probe|Shinobi|shinobi/i.test(full) && /\.(log|json)$/.test(entry)) collected.push(full);
    });
    if (existsSync(logs)) walk(logs);
    writeFileSync(join(out, `logs-${backend}.txt`), collected.join('\n'));
} finally {
    await app.close();
}
