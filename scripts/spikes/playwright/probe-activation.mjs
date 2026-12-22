// Probe, not a check: how long this extension takes to activate and what the extension host holds, in three windows
// (a folder with a solution, a folder without .NET, an empty window). Run through run.sh; ROUNDS (default 3) starts per window,
// the median is printed. NO_EXTENSION=1 starts without this extension (the extension host's memory without it, to compare).
// The activation time is what Developer: Show Running Extensions shows (VS Code's own measure: loading the code plus activate()).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, prepareWorkspace, runCommand, tempRoot } from './lib.mjs';

const rounds = Number(process.env.ROUNDS ?? 3);
const withoutExtension = process.env.NO_EXTENSION === '1';
const only = process.env.WINDOWS?.split(',');

/** Every process below pid, with its resident memory (KiB) and command line */
function processTree(pid) {
    const all = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,args='], { encoding: 'utf8' }).split('\n').filter(Boolean).map(line => {
        const [, p, pp, rss, args] = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
        return { pid: Number(p), ppid: Number(pp), rss: Number(rss), args };
    });
    const tree = [];
    const walk = parent => all.filter(p => p.ppid === parent).forEach(p => { tree.push(p); walk(p.pid); });
    walk(pid);
    return tree;
}

/** The activation row of this extension in Running Extensions: its text (name, "Activation: n ms" or "Startup Activation") */
async function runningExtension(win) {
    await runCommand(win, 'Developer: Show Running Extensions');
    const row = win.locator('.monaco-list-row[aria-label="dotnet-studio"]').first();
    if (!await row.waitFor({ timeout: 10000 }).then(() => true, () => false)) return undefined;
    const time = row.locator('.activation-time').first();
    const text = (await time.textContent().catch(() => '')) ?? '';
    return { text: text.trim() };
}

/** VS Code starts its extension host, file watcher and pty host as the same kind of utility process; the extension host is the one
 *  started with Node options (--dns-result-order, --inspect-port) */
const isExtensionHost = p => /node\.mojom\.NodeService/.test(p.args) && /--dns-result-order|--inspect-port/.test(p.args);

const windows = {
    solution: () => prepareWorkspace(),
    'no-dotnet': () => {
        const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
        const folder = join(work, 'web');
        mkdirSync(join(folder, 'src'), { recursive: true });
        writeFileSync(join(folder, 'package.json'), '{ "name": "web" }\n');
        writeFileSync(join(folder, 'src/index.js'), 'console.log(1);\n');
        return { work, folder };
    },
    empty: () => ({ work: mkdtempSync(join(tempRoot, 'shinobi-pw-')), folder: null }),
    // a folder without .NET with a .http file open: the .http client (onLanguage:http) without a solution
    http: () => {
        const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
        const folder = join(work, 'api');
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'requests.http'), 'GET http://localhost:5000/health\n');
        return { work, folder, args: [join(folder, 'requests.http')] };
    },
};

const median = values => { const s = values.filter(v => v !== undefined).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : undefined; };
const results = {};
for (const [name, make] of Object.entries(windows)) {
    if (only && !only.includes(name)) continue;
    results[name] = { ms: [], hostMb: [], totalMb: [], texts: [] };
    for (let round = 0; round < rounds; round++) {
        const ws = make();
        // EXTENSION_PATH: another build of the extension (the branch it started from, for the numbers before)
        const { app, win } = await launch(ws, { args: ws.args ?? [], ...(withoutExtension ? { extensionPath: null } : process.env.EXTENSION_PATH ? { extensionPath: process.env.EXTENSION_PATH } : {}) });
        // Activation, the solution's load and the first MSBuild evaluations have settled
        await win.waitForTimeout(20000);
        const tree = processTree(app.process().pid);
        const host = tree.find(isExtensionHost);
        const running = withoutExtension ? undefined : await runningExtension(win);
        const ms = running ? Number(running.text.match(/(\d+)\s*ms/)?.[1]) : undefined;
        results[name].ms.push(Number.isFinite(ms) ? ms : undefined);
        results[name].hostMb.push(host ? host.rss / 1024 : undefined);
        results[name].totalMb.push(tree.reduce((sum, p) => sum + p.rss, 0) / 1024);
        results[name].texts.push(running ? running.text : 'not activated');
        console.log(`${name} #${round + 1}: ${running ? running.text : 'not activated'}; extension host ${host ? Math.round(host.rss / 1024) : '?'} MB`);
        await app.close();
    }
}
console.log('\nwindow       activation (median)   extension host RSS (median)');
for (const [name, r] of Object.entries(results)) {
    const ms = median(r.ms);
    console.log(`${name.padEnd(12)} ${(ms === undefined ? 'not activated' : `${ms} ms`).padEnd(21)} ${Math.round(median(r.hostMb) ?? 0)} MB`);
}
