// Drives the debugger probe (probe-debugger/extension.js) in the real VS Code with one C# extension:
//   PROBE_CSHARP=ms        Microsoft's (vsdbg): needs CODE_EXECUTABLE (Microsoft's VS Code) and PW_MS_EXTENSIONS
//   PROBE_CSHARP=open-vsx  muhammad-sammy.csharp (netcoredbg)
// Writes the probe's results to PROBE_OUT and prints them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, tempRoot, appFramework } from './lib.mjs';

const kind = process.env.PROBE_CSHARP ?? 'open-vsx';
const out = process.env.PROBE_OUT ?? join(tempRoot, `probe-${kind}.json`);
const work = mkdtempSync(join(tempRoot, 'shinobi-pw-probe-'));
const folder = join(work, 'App');
mkdirSync(folder, { recursive: true });
const source = join(folder, 'Program.cs');
const program = `using System;
using System.Threading;

class Program
{
    static int Square(int x)
    {
        return x * x; // SQUARE
    }

    static void Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "wait")
        {
            var ticks = 0;
            while (true)
            {
                ticks++; // WAIT
                Thread.Sleep(200);
            }
        }
        var total = 0;
        for (int i = 0; i < 10; i++)
        {
            var s = Square(i); // LOOP
            total += s;
        }
        var holder = new Holder();
        holder.Value = 1;
        holder.Value = 2; // DATA
        try { throw new InvalidOperationException("probe"); } catch (InvalidOperationException) { } // THROW
        Console.WriteLine("RESULT " + Message()); // RESULT
        Console.WriteLine("total " + total); // END
    }

    static string Message() => "before";
}

class Holder { public int Value; }
`;
writeFileSync(source, program);
writeFileSync(join(folder, 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${appFramework()}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
execFileSync('dotnet', ['build', '-nologo', '-v', 'q'], { cwd: folder, stdio: 'inherit' });
const lines = Object.fromEntries(['SQUARE', 'WAIT', 'LOOP', 'DATA', 'THROW', 'RESULT', 'END'].map(m => [m, program.split('\n').findIndex(l => l.includes(`// ${m}`)) + 1]));
const config = join(work, 'probe.json');
writeFileSync(config, JSON.stringify({
    program: join(folder, 'bin', 'Debug', appFramework(), 'App.dll'), cwd: folder, source, lines, out, debugType: 'coreclr',
}));
const csharp = kind === 'ms' ? true : 'open-vsx';
const { app, win } = await launch({ work, folder }, {
    csharp, microsoftOnly: kind === 'ms', args: [`--extensionDevelopmentPath=${join(import.meta.dirname, 'probe-debugger')}`],
    env: { PROBE_CONFIG: config, ...(process.env.PROBE_ONLY && { PROBE_ONLY: process.env.PROBE_ONLY }) }, userSettings: { 'debug.inlineValues': 'auto' },
});
try {
    const end = Date.now() + 8 * 60_000;
    let looked = false;
    while (Date.now() < end) {
        if (!looked && existsSync(`${out}.paused`)) {
            await win.waitForTimeout(3000);
            const values = (await win.locator('.monaco-editor .debug-inline-value').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
            writeFileSync(`${out}.looked`, JSON.stringify(values));
            looked = true;
        }
        if (existsSync(out)) {
            try { if (JSON.parse(readFileSync(out, 'utf8')).done) break; } catch { /* being written */ }
        }
        await win.waitForTimeout(1000);
    }
    console.log(readFileSync(out, 'utf8'));
} finally {
    await app.close();
}
