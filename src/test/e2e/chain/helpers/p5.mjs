// P5's helpers (the side tours S-cpm, S-proxy, S-offline and the part 04b): what the steps need beside steps-lib.mjs (frozen since P0).
// No Playwright and no lib.mjs at the top level (list-ids.mjs imports the chapters under jest): reach them through ctx, and cpm-lib.mjs
// (the old CPM checks' helpers, which import lib.mjs) through cpmLib().
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { homeEnv, tfm } from '../steps-lib.mjs';

/** cpm-lib.mjs (the manager's controls: openTab, selectPackage, chooseVersion, button, projectVersions, the tree's expandAfter...) */
export const cpmLib = () => import('../../cpm-lib.mjs');

/** A file of the workspace (or '' when it is not there) */
export const read = (ctx, rel) => existsSync(ctx.at(rel)) ? readFileSync(ctx.at(rel), 'utf8') : '';

/**
 * Writes a file of the workspace (or a path given whole), again while Windows says it is busy: EBUSY/EPERM while another process has it
 * open (the extension's `dotnet msbuild` reading a project). Waits up to `seconds`.
 */
export async function writeWhenFree(ctx, path, text, seconds = 30) {
    const full = /^([A-Za-z]:)?[\\/]/.test(path) ? path : ctx.at(path);
    let error;
    const ok = await ctx.waitFor(() => {
        try { mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, text); return true; } catch (e) { error = e; return false; }
    }, seconds, 250);
    if (!ok) throw new Error(`${path} could not be written in ${seconds} s: ${error?.message}`);
}

/** Deletes a file or folder (a path given whole), again while Windows says it is busy */
export async function removeWhenFree(ctx, path, seconds = 30) {
    let error;
    const ok = await ctx.waitFor(() => {
        try { rmSync(path, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); return !existsSync(path); } catch (e) { error = e; return false; }
    }, seconds, 500);
    if (!ok) throw new Error(`${path} could not be deleted in ${seconds} s: ${error?.message}`);
}

/**
 * A command with the chapter's environment (steps-lib.mjs homeEnv: its own HOME, no display) and `env` added: { code, out } once it
 * ended (at most `seconds`, then killed). `cwd`: a path given whole (default the workspace).
 */
export function runWith(ctx, command, args, { env = {}, cwd = ctx.at(''), seconds = 300 } = {}) {
    return new Promise(resolve => {
        const child = spawn(command, args, { cwd, env: { ...homeEnv(ctx), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    });
}

/** A nuget.config with only these sources ([name, url]; http ones allowed) */
export const nugetConfig = sources => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n${sources.map(([name, url]) => `    <add key="${name}" value="${url}"${url.startsWith('http:') ? ' allowInsecureConnections="true"' : ''} />\n`).join('')}  </packageSources>\n</configuration>\n`;

/**
 * The real packages (id -> versions) restored from nuget.org into the packages folder the chain's runs share, with what they depend on,
 * for net8.0 (the cpm fixture's projects) and the app's framework: one throwaway project per column of versions. The tours' feeds serve
 * fakes of real ids (one library packed under each id and version); a restore from such a feed must never extract a fake into the shared
 * folder (a later restore of the real package would get it), so the real ones are there first and NuGet takes them from the folder.
 * Returns the exit codes ([0, 0, ...] or the failures).
 */
export async function prefetch(ctx, dir, packages) {
    const width = Math.max(...Object.values(packages).map(versions => versions.length));
    const codes = [];
    for (let i = 0; i < width; i++) {
        const column = Object.entries(packages).filter(([, versions]) => versions[i]).map(([id, versions]) => [id, versions[i]]);
        const folder = join(dir, `p${i}`);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'nuget.config'), nugetConfig([['nuget.org', 'https://api.nuget.org/v3/index.json']]));
        writeFileSync(join(folder, `P${i}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>net8.0;${tfm()}</TargetFrameworks>\n  </PropertyGroup>\n  <ItemGroup>\n${column.map(([id, v]) => `    <PackageReference Include="${id}" Version="[${v}]" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
        const r = await runWith(ctx, 'dotnet', ['restore', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: folder, seconds: 400 });
        codes.push(r.code === 0 ? 0 : `${r.code} ${r.out.slice(-400)}`);
    }
    return codes;
}

/** A library (netstandard2.0, or `framework`) built once in `dir`/pkg: `pack(id, version)` packs it under that id and version into `feedDir` */
export async function packer(ctx, dir, feedDir, { description = 'A package of the local feed', framework = 'netstandard2.0' } = {}) {
    const lib = join(dir, 'pkg');
    mkdirSync(lib, { recursive: true });
    mkdirSync(feedDir, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${framework}</TargetFramework><Authors>Feed Author</Authors><Description>${description}</Description></PropertyGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    const built = await runWith(ctx, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: lib, seconds: 300 });
    const pack = (id, version) => runWith(ctx, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:PackageId=${id}`, `-p:Version=${version}`, '-o', feedDir], { cwd: lib, seconds: 120 });
    return { built, pack };
}
