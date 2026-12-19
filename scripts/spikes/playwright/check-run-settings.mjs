// manual-testing.md, "Run settings in the Testing view": a team's run settings file named by `RunSettingsFilePath` in Directory.Build.props
// (MaxCpuCount 0, an environment variable, a TestRunParameters parameter and a coverage data collector), on a generated solution, in the real
// VS Code with the C# extension (for Debug Test). The projects are those of src/test/unit/services/testing/runSettings.dotnet.test.ts:
// - A and B: NUnit on VSTest (net10.0), C: NUnit on VSTest for net8.0 sharing the file; MR: MSTest runner (Microsoft.Testing.Platform)
// - Run All: the tests that read the parameter and the variable pass in all four projects; A and B each have a test that sleeps 3 s and
//   writes when it ran: the two ran at the same time (MaxCpuCount 0: one VSTest session runs the assemblies in parallel), the span of both
//   is under 5.5 s, not 6; the run's output (the Test Results panel) has no warning about the coverage collector (data collectors only run
//   with Run with Coverage)
// - Debug Test from the Testing view stops at a breakpoint in A (VSTest) and in MR (Microsoft.Testing.Platform)
// - the file renamed: a run says it can't be read and runs without it (the tests run; those reading the settings fail)
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, openSolutionExplorer, settle, check, part, runCommand } from './lib.mjs';
import { testingView, hasResult, brief, watchAttach } from './lib-testing.mjs';

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'RunSettings');
const sleepLog = join(folder, 'sleeps');
const nunitProject = framework => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>${framework}</TargetFramework><IsPackable>false</IsPackable></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="18.0.1" />
    <PackageReference Include="NUnit" Version="4.3.2" />
    <PackageReference Include="NUnit3TestAdapter" Version="5.0.0" />
  </ItemGroup>
</Project>
`;
const nunitTests = ns => `using NUnit.Framework;

namespace ${ns};

public class SettingsTests
{
    [Test]
    public void Param()
    {
        var value = TestContext.Parameters["Env"];
        Assert.That(value, Is.EqualTo("team"));
    }

    [Test]
    public void Variable() => Assert.That(System.Environment.GetEnvironmentVariable("TEAM_VAR"), Is.EqualTo("yes"));
}
`;
// Writes "<start> <end>" in milliseconds into sleeps/<ns>.txt
const sleepTests = ns => `using NUnit.Framework;

namespace ${ns};

public class SleepTests
{
    [Test]
    public void Sleeps()
    {
        var start = System.DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        System.Threading.Thread.Sleep(3000);
        System.IO.Directory.CreateDirectory(@"${sleepLog}");
        System.IO.File.WriteAllText(System.IO.Path.Combine(@"${sleepLog}", "${ns}.txt"), $"{start} {System.DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}");
    }
}
`;
const mstestTests = `namespace MR;

[TestClass]
public class SettingsTests
{
    public TestContext TestContext { get; set; } = null!;

    [TestMethod]
    public void Param()
    {
        var value = TestContext.Properties["Env"]?.ToString();
        Assert.AreEqual("team", value);
    }

    [TestMethod]
    public void Variable() => Assert.AreEqual("yes", Environment.GetEnvironmentVariable("TEAM_VAR"));
}
`;
const NUNIT_LINE = nunitTests('A').split('\n').findIndex(line => line.includes('Is.EqualTo("team")')) + 1;
const MSTEST_LINE = mstestTests.split('\n').findIndex(line => line.includes('Assert.AreEqual("team", value)')) + 1;
const files = {
    'RunSettings.slnx': '<Solution>\n  <Project Path="A/A.csproj" />\n  <Project Path="B/B.csproj" />\n  <Project Path="C/C.csproj" />\n  <Project Path="MR/MR.csproj" />\n</Solution>\n',
    'Directory.Build.props': '<Project><PropertyGroup><RunSettingsFilePath>$(MSBuildThisFileDirectory)team.runsettings</RunSettingsFilePath></PropertyGroup></Project>\n',
    'team.runsettings': `<?xml version="1.0" encoding="utf-8"?>
<RunSettings>
  <RunConfiguration>
    <MaxCpuCount>0</MaxCpuCount>
    <EnvironmentVariables><TEAM_VAR>yes</TEAM_VAR></EnvironmentVariables>
  </RunConfiguration>
  <TestRunParameters><Parameter name="Env" value="team" /></TestRunParameters>
  <DataCollectionRunSettings><DataCollectors><DataCollector friendlyName="XPlat Code Coverage" /></DataCollectors></DataCollectionRunSettings>
</RunSettings>
`,
    'A/A.csproj': nunitProject('net10.0'),
    'A/SettingsTests.cs': nunitTests('A'),
    'A/SleepTests.cs': sleepTests('A'),
    'B/B.csproj': nunitProject('net10.0'),
    'B/SettingsTests.cs': nunitTests('B'),
    'B/SleepTests.cs': sleepTests('B'),
    'C/C.csproj': nunitProject('net8.0'),
    'C/SettingsTests.cs': nunitTests('C'),
    'MR/MR.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableMSTestRunner>true</EnableMSTestRunner></PropertyGroup>
  <ItemGroup><PackageReference Include="MSTest" Version="4.0.1" /></ItemGroup>
</Project>
`,
    'MR/SettingsTests.cs': mstestTests,
    '.vscode/settings.json': '{}\n',
};
for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), text);
}
execSync('dotnet restore RunSettings.slnx', { cwd: folder, stdio: 'ignore' });

const projects = ['A', 'B', 'C', 'MR'];
/** The screens of resultsOutput, each without white space (the terminal wraps long lines anywhere) */
const screens = output => output.split('\f').map(screen => screen.replace(/\s+/g, ''));
const { app, win } = await launch({ work, folder }, { csharp: true, args: ['--password-store=basic'], userSettings: { 'csharp.debug.logging.diagnosticsLog.startDebuggingTracing': true, 'csharp.debug.logging.elapsedTiming': true } });
try {
    await settle(win, await openSolutionExplorer(win));
    const t = testingView(win);
    await t.show();
    const allRan = entries => projects.every(p => t.leaves(entries, `${p} >`).length >= 2 && t.leaves(entries, `${p} >`).every(hasResult));
    const toolbar = win.locator('.debug-toolbar');
    const continueButton = toolbar.locator('.codicon-debug-continue');
    const pausedLine = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();

    await part('discovery', async () => {
        await t.waitFor(async () => (await t.rowTexts()).length >= 4, 60);
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        let entries = [];
        const found = await t.waitFor(async () => { entries = await t.walk(); return projects.every(p => t.leaves(entries, `${p} >`).length >= 2); }, 300);
        check('the tests of A, B, C (net8.0) and MR are discovered', found, brief(entries));
    });

    await part('Run All with the run settings', async () => {
        const started = Date.now();
        const entries = await t.runAndRead(() => runCommand(win, 'Test: Run All Tests'), allRan);
        console.log(`      the run took ${((Date.now() - started) / 1000).toFixed(1)} s with the builds`);
        for (const project of projects) {
            for (const test of ['Param', 'Variable']) {
                const entry = t.leaves(entries, `${project} >`).find(e => e.name === test);
                check(`${project}: ${test} passed (${test === 'Param' ? 'the TestRunParameters parameter' : 'the environment variable'} reached it)`, entry?.state === 'passed', brief(entry ? [entry] : t.leaves(entries, `${project} >`)));
            }
        }
        for (const project of ['A', 'B']) check(`${project}: Sleeps passed`, t.leaves(entries, `${project} >`).find(e => e.name === 'Sleeps')?.state === 'passed');
        const spans = ['A', 'B'].map(ns => join(sleepLog, `${ns}.txt`)).filter(existsSync).map(file => readFileSync(file, 'utf8').trim().split(' ').map(Number));
        const span = spans.length === 2 ? Math.max(...spans.map(s => s[1])) - Math.min(...spans.map(s => s[0])) : NaN;
        console.log(`      the two sleeping tests: ${JSON.stringify(spans)}, ${span} ms from the first start to the last end`);
        check('the two NUnit projects ran in parallel: both 3 s sleeps within 5.5 s, not 6', spans.length === 2 && span < 5500, `${span} ms`);
        const output = await t.resultsOutput();
        console.log(`      the run's output: ${output.length} characters; ${JSON.stringify(output.replace(/\s+/g, ' ').slice(0, 300))}`);
        check('the run\'s output is read (the Test Results panel)', /Param|Passed|passed|Build/i.test(output), output.slice(0, 500));
        // The terminal wraps long lines anywhere, also inside a word: each screen is searched without its white space
        const warning = screens(output).find(screen => /datacollector|XPlatCodeCoverage|coverlet/i.test(screen));
        check('the run\'s output has no warning about the coverage collector', !warning, warning);
    });

    /** Debug Test from the Testing view on `key` with a breakpoint at `line` of `file` */
    const debugTest = async (label, file, line, key) => {
        await win.keyboard.press('Control+p');
        await win.keyboard.type(file);
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(2000);
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
        await editor().locator('.view-lines').first().focus().catch(() => {});
        const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
        if (await glyphs() === 0) await win.keyboard.press('F9');
        check(`${label}: the breakpoint is set`, await t.waitFor(async () => await glyphs() > 0, 5));
        const watch = watchAttach();
        await t.rowAction(await t.rowOf(key), 'Debug Test');
        const stopped = await t.waitFor(async () => await continueButton.isVisible().catch(() => false) && await pausedLine() > 0, 240);
        const processes = watch.stop();
        if (!stopped && process.platform === 'linux') console.log(`      the processes of the Debug Test:\n      ${processes}\n      the Debug Console:\n${(await win.locator('.repl').first().innerText().catch(() => '')).slice(-6000)}`);
        const at = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
        check(`${label}: the debugger stops at the breakpoint (line ${line})`, stopped && at === line, `stopped ${stopped}, line ${at}`);
        for (let i = 0; i < 40 && (await toolbar.isVisible().catch(() => false) || await t.running()); i++) {
            if (await continueButton.isVisible().catch(() => false)) await continueButton.click().catch(() => {});
            await win.waitForTimeout(1500);
        }
        let entries = [];
        await t.waitFor(async () => { entries = await t.walk(); return hasResult(entries.find(e => e.key === key)); }, 60);
        check(`${label}: the test passed after Continue`, entries.find(e => e.key === key)?.state === 'passed', brief(entries.filter(e => e.key === key)));
    };
    await part('Debug Test, VSTest (NUnit)', async () => {
        await t.clearResults();
        await debugTest('VSTest', 'A/SettingsTests.cs', NUNIT_LINE, 'A > A > SettingsTests > Param');
    });
    await part('Debug Test, Microsoft.Testing.Platform (MSTest runner)', async () => {
        await t.clearResults();
        await debugTest('Microsoft.Testing.Platform', 'MR/SettingsTests.cs', MSTEST_LINE, 'MR > MR > SettingsTests > Param');
    });

    await part('the run settings file renamed', async () => {
        renameSync(join(folder, 'team.runsettings'), join(folder, 'team.runsettings.renamed'));
        await t.clearResults();
        const entries = await t.runAndRead(() => runCommand(win, 'Test: Run All Tests'), allRan);
        check('without the file the tests still run (every test has a result)', allRan(entries), brief(t.leaves(entries)));
        check('without the file Param fails (no parameter)', t.leaves(entries, 'A >').find(e => e.name === 'Param')?.state === 'failed', brief(t.leaves(entries, 'A >')));
        check('A: Sleeps still passed', t.leaves(entries, 'A >').find(e => e.name === 'Sleeps')?.state === 'passed', brief(t.leaves(entries, 'A >')));
        const output = await t.resultsOutput();
        const said = screens(output).map(screen => screen.match(/Therunsettingsfile.{0,300}?can'tberead;runningwithoutit\./)?.[0]).find(Boolean);
        console.log(`      the output says (white space taken out): ${said}`);
        check('the run\'s output says the file can\'t be read and runs without it', !!said && said.includes('team.runsettings'), output.replace(/\s+/g, ' ').slice(-1500));
    });
} finally {
    await app.close();
}
