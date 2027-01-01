// Chapter 6, part d: a team's run settings file (check-run-settings.mjs). RunSettings/ in the workspace holds the projects of
// src/test/unit/services/testing/runSettings.dotnet.test.ts, added to Contoso.slnx, and a Directory.Build.props that names
// team.runsettings by RunSettingsFilePath (MaxCpuCount 0, an environment variable, a TestRunParameters parameter, a coverage collector):
// A and B NUnit on VSTest, C NUnit on VSTest for net8.0, MR the MSTest runner (Microsoft.Testing.Platform). The props file sits in
// RunSettings/, so Contoso's own test projects run without the file.
// - Run All: Param and Variable pass in all four (the settings reached them); A's and B's 3 s sleeps ran at the same time; the run's
//   output has no warning about the coverage collector
// - Debug Test from the Testing view stops at a breakpoint in A (VSTest) and in MR (Microsoft.Testing.Platform)
// - the file renamed: the run says it can't be read and runs without it
//
// Fixtures -> how they enter the chain: 6.40 writes RunSettings/ and adds its projects to Contoso.slnx (kept by the marks of the steps
// after it); 6.44 puts Contoso.slnx back and deletes the folder.
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { json, recorded, runIn, tfm } from '../steps-lib.mjs';
import { brief, debuggerOf, hasResult, openAt, testing, writeFiles, writeWhenFree } from '../helpers/p7.mjs';

const PROJECTS = ['A', 'B', 'C', 'MR'];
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
const sleepTests = (ns, sleepLog) => `using NUnit.Framework;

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
const sleepLog = ctx => ctx.at('RunSettings', 'sleeps');
/** The screens of resultsOutput, each without white space (the terminal wraps long lines anywhere) */
const screens = output => output.split('\f').map(screen => screen.replace(/\s+/g, ''));
const allRan = t => entries => PROJECTS.every(p => t.leaves(entries, `${p} >`).length >= 2 && t.leaves(entries, `${p} >`).every(hasResult));

/** Debug Test from the Testing view on `key` with a breakpoint at `line` of `file`: stops there, the test passes after Continue */
async function debugTest(ctx, file, line, key) {
    const t = await testing(ctx);
    const d = debuggerOf(ctx);
    await d.stopLeftover();
    await t.clearResults();
    await openAt(ctx, file, line);
    const glyphs = () => ctx.win.locator('.editor-group-container.active .monaco-editor .glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    if (await glyphs() === 0) await d.setBreakpoint();
    ctx.record('breakpoint-set', await ctx.waitFor(async () => await glyphs() > 0, 5, 200));
    const { watchAttach } = await import('../../lib-testing.mjs');
    const watch = watchAttach();
    await t.rowAction(await t.rowOf(key), 'Debug Test');
    const stopped = await ctx.waitFor(async () => { const s = await d.pausedState(); return s.paused && s.pausedLine > 0; }, 240);
    const processes = watch.stop();
    if (!stopped && process.platform === 'linux') ctx.note(`the processes of the Debug Test: ${processes}`);
    const at = (await d.pausedState()).cursorLine;
    ctx.record('stops-at-breakpoint', stopped && at === line, `stopped ${stopped}, line ${at}`);
    await d.continueToEnd(90);
    let entries = [];
    await ctx.waitFor(async () => { entries = await t.walk(300); return hasResult(entries.find(e => e.key === key)); }, 60, 1000);
    ctx.record('passed', entries.find(e => e.key === key)?.state === 'passed', brief(entries.filter(e => e.key === key)));
}

export default {
    id: 6, title: 'Tests', from: 'checkpoint-2',
    steps: [
        {
            id: '6.40', title: 'Run settings: RunSettings/ with team.runsettings named in its Directory.Build.props; its four test projects discovered', budget: 600,
            tour: {
                do: 'Add RunSettings/ (A, B, C on net8.0, MR; Directory.Build.props with RunSettingsFilePath to team.runsettings) to Contoso.slnx; **Refresh Tests**.',
                expect: 'The tests of A, B, C and MR are listed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const log = sleepLog(ctx);
                await writeFiles(ctx, {
                    'RunSettings/Directory.Build.props': '<Project><PropertyGroup><RunSettingsFilePath>$(MSBuildThisFileDirectory)team.runsettings</RunSettingsFilePath></PropertyGroup></Project>\n',
                    'RunSettings/team.runsettings': `<?xml version="1.0" encoding="utf-8"?>
<RunSettings>
  <RunConfiguration>
    <MaxCpuCount>0</MaxCpuCount>
    <EnvironmentVariables><TEAM_VAR>yes</TEAM_VAR></EnvironmentVariables>
  </RunConfiguration>
  <TestRunParameters><Parameter name="Env" value="team" /></TestRunParameters>
  <DataCollectionRunSettings><DataCollectors><DataCollector friendlyName="XPlat Code Coverage" /></DataCollectors></DataCollectionRunSettings>
</RunSettings>
`,
                    'RunSettings/A/A.csproj': nunitProject(tfm()),
                    'RunSettings/A/SettingsTests.cs': nunitTests('A'),
                    'RunSettings/A/SleepTests.cs': sleepTests('A', log),
                    'RunSettings/B/B.csproj': nunitProject(tfm()),
                    'RunSettings/B/SettingsTests.cs': nunitTests('B'),
                    'RunSettings/B/SleepTests.cs': sleepTests('B', log),
                    'RunSettings/C/C.csproj': nunitProject('net8.0'),
                    'RunSettings/C/SettingsTests.cs': nunitTests('C'),
                    'RunSettings/MR/MR.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>${tfm()}</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable><EnableMSTestRunner>true</EnableMSTestRunner></PropertyGroup>
  <ItemGroup><PackageReference Include="MSTest" Version="4.0.1" /></ItemGroup>
</Project>
`,
                    'RunSettings/MR/SettingsTests.cs': mstestTests,
                });
                for (const p of PROJECTS) {
                    const restored = await runIn(ctx, 'dotnet', ['restore', `RunSettings/${p}/${p}.csproj`], { seconds: 240 });
                    if (restored.code !== 0) throw new Error(`dotnet restore ${p}: ${restored.out.slice(-800)}`);
                }
                const slnx = readFileSync(ctx.at('Contoso.slnx'), 'utf8');
                ctx.state.slnx = slnx;
                await writeWhenFree(ctx, 'Contoso.slnx', slnx.replace('</Solution>', `${PROJECTS.map(p => `  <Project Path="RunSettings/${p}/${p}.csproj" />\n`).join('')}</Solution>`));
                const t = await testing(ctx);
                await t.show();
                await ctx.waitFor(async () => (await t.rowTexts()).length >= 7, 90);
                await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                let entries = [];
                const found = await ctx.waitFor(async () => { entries = await t.walk(400); return PROJECTS.every(p => t.leaves(entries, `${p} >`).length >= 2); }, 300, 2000);
                ctx.record('discovered', found, brief(entries));
            },
            expect: recorded(['discovered']),
        },
        {
            id: '6.41', title: 'Run All with the run settings: the parameter and the variable reach the tests; A and B run in parallel; no coverage warning', budget: 900,
            tour: {
                do: 'Run **Test: Run All Tests**; open the **Test Results** output.',
                expect: 'Param and Variable passed in A, B, C and MR; A\'s and B\'s 3 s sleeps ran at the same time (under 5.5 s for both); no warning about the coverage collector.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await t.clearResults();
                const entries = await t.runAndRead(() => ctx.L.runCommand(ctx.win, 'Test: Run All Tests'), allRan(t), 600);
                for (const project of PROJECTS) {
                    for (const test of ['Param', 'Variable']) {
                        const entry = t.leaves(entries, `${project} >`).find(e => e.name === test);
                        ctx.record(test === 'Param' ? 'param-passed' : 'variable-passed', entry?.state === 'passed', `${project}: ${brief(entry ? [entry] : t.leaves(entries, `${project} >`))}`);
                    }
                }
                for (const project of ['A', 'B']) ctx.record('sleeps-passed', t.leaves(entries, `${project} >`).find(e => e.name === 'Sleeps')?.state === 'passed', project);
                const spans = ['A', 'B'].map(ns => join(sleepLog(ctx), `${ns}.txt`)).filter(existsSync).map(file => readFileSync(file, 'utf8').trim().split(' ').map(Number));
                const span = spans.length === 2 ? Math.max(...spans.map(s => s[1])) - Math.min(...spans.map(s => s[0])) : NaN;
                ctx.record('parallel', spans.length === 2 && span < 5500, `${span} ms (${json(spans)})`);
                const output = await t.resultsOutput();
                ctx.record('output-read', /Param|Passed|passed|Build/i.test(output), output.slice(0, 500));
                const warning = screens(output).find(screen => /datacollector|XPlatCodeCoverage|coverlet/i.test(screen));
                ctx.record('no-coverage-warning', !warning, warning);
            },
            expect: recorded(['param-passed', 'variable-passed', 'sleeps-passed', 'parallel', 'output-read', 'no-coverage-warning']),
        },
        {
            id: '6.42', title: 'Debug Test with the run settings: stops at a breakpoint in A (VSTest) and in MR (Microsoft.Testing.Platform)', budget: 720,
            tour: {
                do: 'A breakpoint in A\'s Param; **Debug Test** on it in the Testing view; **Continue**. The same in MR.',
                expect: 'The debugger stops at the breakpoint\'s line each time; the test passed after Continue.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await debugTest(ctx, 'RunSettings/A/SettingsTests.cs', NUNIT_LINE, 'A > A > SettingsTests > Param');
                await debugTest(ctx, 'RunSettings/MR/SettingsTests.cs', MSTEST_LINE, 'MR > MR > SettingsTests > Param');
                const d = debuggerOf(ctx);
                await d.stopLeftover();
                await d.removeBreakpoints();
            },
            expect: recorded(['breakpoint-set', 'stops-at-breakpoint', 'passed']),
        },
        {
            id: '6.43', title: 'The run settings file renamed: the run says it can\'t be read and runs without it', budget: 900, detour: true,
            tour: {
                do: 'Rename RunSettings/team.runsettings; **Test: Run All Tests**.',
                expect: 'Every test has a result; Param fails (no parameter), A\'s Sleeps passed; the output says the file can\'t be read and runs without it.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                renameSync(ctx.at('RunSettings', 'team.runsettings'), ctx.at('RunSettings', 'team.runsettings.renamed'));
                const t = await testing(ctx);
                await t.clearResults();
                // the Testing view in the side bar again (6.42's Debug Test left Run and Debug there): the Cancel button the run's wait
                // watches is in its title, and the wait for the run's start ran its 20 s (2026-12-30)
                await t.show();
                const entries = await t.runAndRead(() => ctx.L.runCommand(ctx.win, 'Test: Run All Tests'), allRan(t), 600);
                ctx.record('still-run', allRan(t)(entries), brief(t.leaves(entries)));
                ctx.record('param-fails', t.leaves(entries, 'A >').find(e => e.name === 'Param')?.state === 'failed', brief(t.leaves(entries, 'A >')));
                ctx.record('sleeps-passed', t.leaves(entries, 'A >').find(e => e.name === 'Sleeps')?.state === 'passed', brief(t.leaves(entries, 'A >')));
                const output = await t.resultsOutput();
                const said = screens(output).map(screen => screen.match(/Therunsettingsfile.{0,300}?can'tberead;runningwithoutit\./)?.[0]).find(Boolean);
                ctx.record('says-cant-read', !!said && said.includes('team.runsettings'), output.replace(/\s+/g, ' ').slice(-1500));
            },
            expect: recorded(['still-run', 'param-fails', 'sleeps-passed', 'says-cant-read']),
        },
        {
            id: '6.44', title: 'Clean-up: RunSettings/ out of Contoso.slnx and deleted', budget: 120, cleanup: '6.40',
            tour: { do: '(Contoso.slnx back as it was; RunSettings/ deleted)', expect: 'The Testing view lists Contoso\'s three test projects only.' },
            run: async ctx => {
                await debuggerOf(ctx).stopLeftover();
                if (ctx.state.slnx) await writeWhenFree(ctx, 'Contoso.slnx', ctx.state.slnx);
                else await writeWhenFree(ctx, 'Contoso.slnx', readFileSync(ctx.at('Contoso.slnx'), 'utf8').replace(/ {2}<Project Path="RunSettings\/[^"]+" \/>\n/g, ''));
                rmSync(ctx.at('RunSettings'), { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
            },
            expect: [{
                id: '6.44/three-projects',
                check: async ctx => {
                    const t = await testing(ctx);
                    await t.show();
                    let texts = [];
                    const ok = await ctx.waitFor(async () => { texts = (await t.rowTexts()).filter(text => !/^\s/.test(text)); return !texts.some(text => /^(A|B|C|MR)\b/.test(text)); }, 60);
                    return { ok, detail: json(texts) };
                },
            }],
        },
    ],
};
