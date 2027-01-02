/**
 * src/test/e2e/lib/sdk.mjs: whether the .NET in use is source-built (a Linux distribution's package) rather than Microsoft's build, read
 * from the placeholder file version 42.42.42.42424 that source-built assemblies carry. The chain marks #132 (dotnet watch of a net10 app)
 * and #221 (the language server and .NET 11's source generators) as known issues only there. Fake .NET folders here: files with the
 * version strings of each build (the SDK version is given, so no dotnet runs). The module is ESM, so each case runs in a node child process.
 */
import { execFile } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/lib/sdk.mjs')).href;
const dirs: string[] = [];
afterAll(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function run(body: string): Promise<any> {
    const script = `import * as m from ${JSON.stringify(moduleUrl)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result ?? null));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], (error, stdout, stderr) => {
        if (error) fail(new Error(stderr || String(error))); else ok(JSON.parse(stdout));
    }));
}

const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
/** A binary-like file with the file version a build stamps into it */
const assembly = (version: string) => `MZ\u0000\u0000...FileVersion\u0000${version}\u0000...`;
const generators = (root: string, pack: string) => join(root, 'packs', 'Microsoft.NETCore.App.Ref', pack, 'analyzers', 'dotnet', 'cs');

/** A .NET folder with SDK 11.0.101 and the targeting packs 10.0.16, 11.0.0 and 11.0.1: source-built or Microsoft's */
function dotnetRoot(sourceBuilt: boolean): string {
    const root = mkdtempSync(join(tmpdir(), 'sdk-mjs-'));
    dirs.push(root);
    const version = sourceBuilt ? '42.42.42.42424' : '11.0.15.7004';
    write(join(root, 'sdk', '11.0.101', 'dotnet.dll'), assembly(version));
    write(join(root, 'sdk', '10.0.116', 'dotnet.dll'), assembly(sourceBuilt ? '42.42.42.42424' : '10.0.16.1234'));
    write(join(generators(root, '11.0.1'), 'Microsoft.Extensions.Logging.Generators.dll'), assembly(version));
    // an older pack of the same major that says otherwise: the newest counts
    write(join(generators(root, '11.0.0'), 'Microsoft.Extensions.Logging.Generators.dll'), assembly(sourceBuilt ? '11.0.0.1' : '42.42.42.42424'));
    write(join(generators(root, '10.0.16'), 'System.Text.Json.SourceGeneration.dll'), assembly(sourceBuilt ? '42.42.42.42424' : '10.0.16.1234'));
    return root;
}

describe('e2e lib/sdk.mjs', () => {
    const source = dotnetRoot(true);
    const microsoft = dotnetRoot(false);

    it('reads the SDK as source-built from its dotnet.dll, Microsoft\'s not', async () => {
        const r = await run(`return [m.sdkInUse({ root: ${JSON.stringify(source)}, version: '11.0.101' }), m.sdkInUse({ root: ${JSON.stringify(microsoft)}, version: '11.0.101' })];`);
        expect(r[0]).toEqual({ root: source, version: '11.0.101', major: 11, sourceBuilt: true });
        expect(r[1]).toEqual({ root: microsoft, version: '11.0.101', major: 11, sourceBuilt: false });
    });

    it('#132: a source-built SDK 11 with an older app only; a net11 app, Microsoft\'s SDK and a source-built SDK 10 are real runs', async () => {
        const r = await run(`
            const s = ${JSON.stringify(source)}, ms = ${JSON.stringify(microsoft)};
            return [m.watchCrashes132(10, { root: s, version: '11.0.101' }), m.watchCrashes132(8, { root: s, version: '11.0.101' }),
                m.watchCrashes132(11, { root: s, version: '11.0.101' }), m.watchCrashes132(10, { root: ms, version: '11.0.101' }),
                m.watchCrashes132(8, { root: s, version: '10.0.116' })];`);
        expect(r).toEqual([true, true, false, false, false]);
    });

    it('#221: the newest targeting pack of a net11 app with source-built generators only', async () => {
        const r = await run(`
            const s = ${JSON.stringify(source)}, ms = ${JSON.stringify(microsoft)};
            return [m.generatorsNotLoaded221(11, { root: s }), m.generatorsNotLoaded221(11, { root: ms }), m.generatorsNotLoaded221(10, { root: s }),
                m.generatorsNotLoaded221(12, { root: s }), m.targetingPack(s, 11).split(/[\\\\/]/).pop()];`);
        expect(r).toEqual([true, false, false, false, '11.0.1']);
    });

    it('a pack without the logging generator is read from another generator of it', async () => {
        const r = await run(`return m.sourceBuiltGenerators(${JSON.stringify(source)}, 10);`);
        expect(r).toBe(true);
    });

    it('nothing is source-built without a dotnet, an SDK folder or a pack', async () => {
        const empty = mkdtempSync(join(tmpdir(), 'sdk-mjs-'));
        dirs.push(empty);
        const r = await run(`return [m.dotnetRootOnPath('') === undefined,
            m.sdkInUse({ root: ${JSON.stringify(empty)}, version: '11.0.101' }).sourceBuilt, m.sourceBuiltGenerators(${JSON.stringify(empty)}, 11),
            m.watchCrashes132(10, { root: ${JSON.stringify(empty)}, version: '11.0.101' })];`);
        expect(r).toEqual([true, false, false, false]);
    });

    it.skipIf(process.platform === 'win32')('finds the dotnet on PATH through its link (/usr/bin/dotnet -> /usr/share/dotnet)', async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), 'sdk-mjs-')));
        dirs.push(root);
        write(join(root, 'share', 'dotnet', 'dotnet'), '#!/bin/sh\n');
        mkdirSync(join(root, 'bin'));
        symlinkSync(join(root, 'share', 'dotnet', 'dotnet'), join(root, 'bin', 'dotnet'));
        const r = await run(`return [m.dotnetRootOnPath(${JSON.stringify(`${join(root, 'nothing')}:${join(root, 'bin')}`)}), m.dotnetRootOnPath('')];`);
        expect(r).toEqual([join(root, 'share', 'dotnet'), null]);
    });
});
