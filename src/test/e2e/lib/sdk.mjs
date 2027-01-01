// Whether the .NET in use is a source-built one (a Linux distribution's package, e.g. Arch's and Manjaro's dotnet-sdk, or Homebrew's)
// rather than Microsoft's build. Two known issues happen only with a source-built SDK 11, never with Microsoft's:
//   #132  dotnet watch of a net10.0 app ends at once (the SDK's Hot Reload agent for .NET 10 apps needs .NET 11)
//   #221  the C# language server (on .NET 10) cannot load .NET 11's source generators (CS8795, CS9113 in the editor)
// The chain marks their steps as known issues only where this says source-built, so on Microsoft's SDK they pass or fail for real.
//
// The marker: a source-built assembly carries the placeholder file version 42.42.42.42424 (Arcade's for a build that is not an official
// one); Microsoft's carry the real one (11.0.15.7004 in SDK 11.0.101). Checked in the file each issue is about: the SDK's dotnet.dll
// (#132) and the targeting pack's source generators (#221: the files the language server fails to load). The RID in `dotnet --info`
// (arch-x64 instead of linux-x64) says it too, but a distribution may build a portable SDK with linux-x64; the placeholder is in every
// source build. Cheap: one `dotnet --version` and a few files of some MB read once per run. No Playwright here.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

/** The file version of a source-built .NET assembly */
export const PLACEHOLDER_VERSION = '42.42.42.42424';

const exe = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet';
const cache = new Map();
const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); };

/** Whether `file` is a source-built assembly (it carries the placeholder version); false when it is missing */
export const sourceBuiltFile = file => once(`file:${file}`, () => existsSync(file) && readFileSync(file).includes(PLACEHOLDER_VERSION));

/** The folder of the `dotnet` the PATH finds first (its link followed: /usr/bin/dotnet -> /usr/share/dotnet), or undefined */
export function dotnetRootOnPath(path = process.env.PATH ?? '') {
    for (const dir of path.split(delimiter)) {
        if (dir && existsSync(join(dir, exe))) return dirname(realpathSync(join(dir, exe)));
    }
    return undefined;
}

/** The version of the SDK `<root>/dotnet` picks (global.json aside), e.g. 11.0.101, or undefined */
export const sdkVersionOf = root => once(`version:${root}`, () => {
    try { return execFileSync(join(root, exe), ['--version'], { encoding: 'utf8', timeout: 30000 }).trim(); } catch { return undefined; }
});

/**
 * The SDK in use under `root` (default: the `dotnet` on PATH): { root, version, major, sourceBuilt }. `version` can be given (tests, or
 * a version already known); otherwise `dotnet --version`. undefined when there is no dotnet.
 */
export function sdkInUse({ root = dotnetRootOnPath(), version } = {}) {
    if (!root) return undefined;
    version ??= sdkVersionOf(root);
    if (!version) return undefined;
    return { root, version, major: Number(version.split('.')[0]), sourceBuilt: sourceBuiltFile(join(root, 'sdk', version, 'dotnet.dll')) };
}

/** The newest targeting pack of `major` under `root` (packs/Microsoft.NETCore.App.Ref/<major>.x.y), or undefined */
export function targetingPack(root, major) {
    const packs = join(root, 'packs', 'Microsoft.NETCore.App.Ref');
    if (!existsSync(packs)) return undefined;
    const versions = readdirSync(packs).filter(v => v.split('.')[0] === String(major)).map(v => ({ v, parts: v.split(/[.-]/).slice(0, 3).map(Number) }));
    versions.sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2]);
    return versions.length ? join(packs, versions[0].v) : undefined;
}

/** Whether the source generators of the targeting pack of `major` under `root` are source-built (#221) */
export function sourceBuiltGenerators(root, major) {
    const pack = root && targetingPack(root, major);
    if (!pack) return false;
    const cs = join(pack, 'analyzers', 'dotnet', 'cs');
    const logging = join(cs, 'Microsoft.Extensions.Logging.Generators.dll');
    if (existsSync(logging)) return sourceBuiltFile(logging);
    const any = existsSync(cs) ? readdirSync(cs).find(f => f.endsWith('.dll')) : undefined;
    return !!any && sourceBuiltFile(join(cs, any));
}

/**
 * #132: dotnet watch of an app on .NET `appMajor` crashes at its start: the SDK in use (`root`, default the PATH's dotnet) is a
 * source-built SDK 11 or later and the app targets an older .NET (its Hot Reload agent for that app is built against the SDK's own)
 */
export function watchCrashes132(appMajor, { root, version } = {}) {
    const sdk = sdkInUse({ root, version });
    return !!sdk?.sourceBuilt && sdk.major >= 11 && appMajor < sdk.major;
}

/**
 * #221: the C# language server cannot load the source generators of a project on .NET `appMajor` (11 or later): its targeting pack
 * under `root` (default the PATH's dotnet, which the language server uses) is source-built
 */
export function generatorsNotLoaded221(appMajor, { root = dotnetRootOnPath() } = {}) {
    return appMajor >= 11 && sourceBuiltGenerators(root, appMajor);
}
