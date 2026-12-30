// Which .NET the checks' apps target: appFramework(), the one answer for every check. The sample (scripts/screenshots/sample) and
// most fixtures are written for net10.0; retarget() (in prepareWorkspace and prepareFixture) moves their copies onto appFramework(),
// and a check that writes a project, names an output folder (bin/Debug/<tfm>) or asserts a framework uses appFramework() too. Only
// checks that test an older framework on purpose (net8.0, net48, the older half of a multi-target) name it literally.
//
// PW_TFM unset (or `sdk`): the SDK's own version (`dotnet --version`'s major, e.g. net11.0), or the newest older runtime when the
//   SDK's runtime can't be debugged (see debuggableRuntime).
// PW_TFM=net11.0 (any TFM): everything on that framework, without a fallback (CI sets net11.0).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The TFM the sample and the fixtures are written for: what retarget() replaces */
export const writtenFramework = 'net10.0';

const run = args => execFileSync('dotnet', args, { encoding: 'utf8' });

/** net<major>.0 of the SDK `dotnet` on PATH picks (global.json aside) */
export function sdkFramework() {
    return `net${run(['--version']).trim().split('.')[0]}.0`;
}

/** The newest Microsoft.NETCore.App of each major: major -> its folder */
function runtimes() {
    const newest = new Map();
    for (const line of run(['--list-runtimes']).split(/\r?\n/)) {
        const m = /^Microsoft\.NETCore\.App (\d+)\.(\d+)\.(\d+)\S* \[(.+)\]$/.exec(line.trim());
        if (!m) continue;
        const [, major, minor, patch, dir] = m;
        const version = [Number(major), Number(minor), Number(patch)];
        const known = newest.get(Number(major));
        if (!known || compare(version, known.version) > 0) newest.set(Number(major), { version, folder: join(dir, `${major}.${minor}.${patch}`) });
    }
    return newest;
}
const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * Whether netcoredbg can debug an app on the runtime of `major` in `folder`: a source-built .NET 11 runtime (Arch's dotnet-runtime 11.0.1)
 * ships a DAC (libmscordaccore.so) that netcoredbg crashes on at the app's start (docs/roadmap.md, "Upstream fixes we can contribute").
 * Source-built DACs carry the placeholder version 42.42.42.42424; Arch's source-built 10.0 has it too and works, so only 11 and later
 * with it count as not debuggable. Windows, macOS and Microsoft's builds: yes.
 */
export function debuggableRuntime(folder, major) {
    const dac = join(folder, 'libmscordaccore.so');
    if (major < 11 || !existsSync(dac)) return true;
    return !readFileSync(dac).includes('@(#)Version 42.42.42.42424');
}

/** The SDK's own framework, or the newest runtime below it that can be debugged when its own can't */
function sdkFrameworkDebuggable() {
    const own = sdkFramework();
    const major = Number(/^net(\d+)\.0$/.exec(own)[1]);
    const installed = runtimes();
    for (let m = major; m >= 8; m--) {
        const runtime = installed.get(m);
        if (runtime && debuggableRuntime(runtime.folder, m)) return `net${m}.0`;
    }
    return own;
}

let cached;
/** The framework the checks' apps target: PW_TFM, else the SDK's own where its runtime can be debugged */
export function appFramework() {
    const wanted = process.env.PW_TFM;
    if (wanted && wanted !== 'sdk') return wanted;
    return cached ??= sdkFrameworkDebuggable();
}

const retargeted = /\.(csproj|fsproj|vbproj|props|targets|json|slnx|sln)$/i;
/** Rewrites net10.0 to appFramework() in the project, MSBuild and JSON files below `folder` (launch.json's program paths too) */
export function retarget(folder) {
    const tfm = appFramework();
    if (tfm === writtenFramework) return;
    const walk = dir => {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) { if (entry !== 'node_modules' && entry !== '.git') walk(full); continue; }
            if (!retargeted.test(entry)) continue;
            const text = readFileSync(full, 'utf8');
            if (text.includes(writtenFramework)) writeFileSync(full, text.replaceAll(writtenFramework, tfm));
        }
    };
    walk(folder);
}

/** ` -f <framework>` for `dotnet new` (templates have their own default otherwise: Aspire's net10.0, Blazor's the SDK's) */
export function templateFramework() {
    return ` -f ${appFramework()}`;
}

/** The major version of appFramework() (11 for net11.0), e.g. for package versions that follow the framework */
export function appFrameworkMajor() {
    return Number(/^net(\d+)\./.exec(appFramework())?.[1] ?? 10);
}
