/**
 * src/test/e2e/frameworks.mjs: appFramework(), the framework every Playwright check's apps target (PW_TFM, else the SDK's own), and
 * retarget(), which moves the copies of the sample and the fixtures (written for net10.0) onto it. The module is ESM, so each case runs
 * in a node child process with PW_TFM set (no dotnet is run then).
 */
import { execFile } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const moduleUrl = pathToFileURL(resolve(__dirname, '../../e2e/frameworks.mjs')).href;
const dirs: string[] = [];
afterAll(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })));

/** Runs `body` (an async function body with `m` = the module, `dir` = a fresh folder) in node with PW_TFM and returns what it returns */
function run(tfm: string, body: string): Promise<any> {
    const dir = mkdtempSync(join(tmpdir(), 'frameworks-mjs-'));
    dirs.push(dir);
    const script = `import * as m from ${JSON.stringify(moduleUrl)};
import * as fs from 'node:fs'; import { join } from 'node:path';
const dir = ${JSON.stringify(dir)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, PW_TFM: tfm } },
        (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

describe('e2e frameworks.mjs', () => {
    it('PW_TFM is the framework of the apps, its major and the -f of dotnet new', async () => {
        const result = await run('net11.0', 'return [m.appFramework(), m.appFrameworkMajor(), m.templateFramework()];');
        expect(result).toEqual(['net11.0', 11, ' -f net11.0']);
    });

    it('retarget() rewrites net10.0 in project, MSBuild and JSON files, not in code or older frameworks', async () => {
        const result = await run('net11.0', `
            fs.mkdirSync(join(dir, 'App', '.vscode'), { recursive: true });
            fs.writeFileSync(join(dir, 'App', 'App.csproj'), '<TargetFrameworks>net10.0;net8.0</TargetFrameworks>');
            fs.writeFileSync(join(dir, 'Directory.Build.props'), "<PropertyGroup Condition=\\"'$(TargetFramework)' == 'net10.0'\\" />");
            fs.writeFileSync(join(dir, 'App', '.vscode', 'launch.json'), '{ "program": "bin/Debug/net10.0/App.dll" }');
            fs.writeFileSync(join(dir, 'App', 'Program.cs'), '// net10.0');
            m.retarget(dir);
            const read = p => fs.readFileSync(join(dir, p), 'utf8');
            return [read('App/App.csproj'), read('Directory.Build.props'), read('App/.vscode/launch.json'), read('App/Program.cs')];`);
        expect(result).toEqual([
            '<TargetFrameworks>net11.0;net8.0</TargetFrameworks>',
            "<PropertyGroup Condition=\"'$(TargetFramework)' == 'net11.0'\" />",
            '{ "program": "bin/Debug/net11.0/App.dll" }',
            '// net10.0',
        ]);
    });

    it('retarget() leaves the copies alone when the apps target net10.0', async () => {
        const result = await run('net10.0', `
            fs.writeFileSync(join(dir, 'App.csproj'), '<TargetFramework>net10.0</TargetFramework>');
            m.retarget(dir);
            return fs.readFileSync(join(dir, 'App.csproj'), 'utf8');`);
        expect(result).toBe('<TargetFramework>net10.0</TargetFramework>');
    });
});
