// The Test Explorer end to end with real dotnet: xUnit v3 and MSTest runner projects, built, discovered and run
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { cannotRun } from '../../testSupport/cannotRun';

vi.mock('vscode', () => {
    class Collection {
        private readonly map = new Map<string, any>();
        constructor(private readonly owner?: any) { }
        add(item: any) { item.parent = this.owner; this.map.set(item.id, item); }
        delete(id: string) { this.map.delete(id); }
        get(id: string) { return this.map.get(id); }
        replace(items: any[]) { this.map.clear(); items.forEach(item => this.add(item)); }
        forEach(callback: (item: any) => void) { [...this.map.values()].forEach(callback); }
        get size() { return this.map.size; }
    }
    class TestMessage {
        location: unknown;
        constructor(public message: string) { }
        static diff(message: string, expected: string, actual: string) { return Object.assign(new TestMessage(message), { expectedOutput: expected, actualOutput: actual }); }
    }
    const runs: any[] = [];
    const controller: any = {
        items: new Collection(),
        profiles: [] as any[],
        createTestItem: (id: string, label: string, uri?: unknown) => {
            const item: any = { id, label, uri };
            item.children = new Collection(item);
            return item;
        },
        createRunProfile: (label: string, kind: number, handler: Function) => controller.profiles.push({ label, kind, handler }),
        createTestRun: () => {
            const events: string[] = [];
            const run = {
                events, messages: new Map<string, any>(), output: [] as string[],
                enqueued: (item: any) => events.push(`enqueued ${item.label}`),
                started: (item: any) => events.push(`started ${item.label}`),
                passed: (item: any) => events.push(`passed ${item.label}`),
                skipped: (item: any) => events.push(`skipped ${item.label}`),
                failed: (item: any, message: any) => { events.push(`failed ${item.label}`); run.messages.set(item.label, message); },
                errored: (item: any, message: any) => { events.push(`errored ${item.label}`); run.messages.set(item.label, message); },
                appendOutput: (text: string) => { run.output.push(text); },
                end: () => events.push('end'),
            };
            runs.push(run);
            return run;
        },
        dispose: () => { },
    };
    const disposable = { dispose: () => { } };
    return {
        controller, runs, TestMessage,
        tests: { createTestController: () => controller },
        TestRunProfileKind: { Run: 1, Debug: 2 },
        StatusBarAlignment: { Left: 1, Right: 2 },
        window: { createStatusBarItem: () => ({ text: '', show() { }, hide() { }, dispose() { } }) },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        Range: class { constructor(public startLine: number, public startCharacter: number, public endLine: number, public endCharacter: number) { } },
        Location: class { constructor(public uri: unknown, public range: unknown) { } },
        tasks: { onDidEndTaskProcess: () => disposable },
        debug: { onDidStartDebugSession: () => disposable },
        workspace: { workspaceFolders: undefined, saveAll: async () => true, getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        commands: { executeCommand: async () => undefined },
    };
});

import * as vscode from 'vscode';
import { TestExplorer } from '../../../../services/testing/testExplorer';
import { evaluateTestProject, installedRuntimeMajors, pickTestFramework } from '../../../../services/testing/testProjects';

const mock = vscode as any;
const hasDotnet = spawnSync('dotnet', ['--version']).status === 0;
const hasMono = spawnSync('mono', ['--version']).status === 0;

const projects: Record<string, string> = {
    'X3/X3.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
  <ItemGroup><PackageReference Include="xunit.v3" Version="3.2.2" /><Using Include="Xunit" /></ItemGroup>
</Project>`,
    'X3/MathTests.cs': `namespace X3.Math;
public class MathTests
{
    [Fact] public void Adds() => Assert.Equal(2, 1 + 1);
    [Fact] public void Fails() => Assert.Equal(3, 1 + 1);
    [Theory, InlineData(1), InlineData(2)] public void Positive(int x) => Assert.True(x > 0);
}
`,
    'MR/MR.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings><EnableMSTestRunner>true</EnableMSTestRunner></PropertyGroup>
  <ItemGroup><PackageReference Include="MSTest" Version="4.0.1" /></ItemGroup>
</Project>`,
    'MR/MathTests.cs': `namespace MR;
[TestClass]
public class MathTests
{
    [TestMethod] public void Adds() => Assert.AreEqual(2, 1 + 1);
    [TestMethod, DataRow(1), DataRow(2)] public void Positive(int x) => Assert.IsTrue(x > 0);
}
`,
    // Multi-targeted VSTest project (xUnit v2): net472 can't run (or be built without reference assemblies) on Linux
    'MT/MT.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFrameworks>net472;net8.0;net10.0</TargetFrameworks></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.3" />
  </ItemGroup>
</Project>`,
    // net472 next to net8.0 with Select Framework on net472: outside Windows the tests run under Mono
    'FX/FX.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFrameworks>net8.0;net472</TargetFrameworks><LangVersion>latest</LangVersion></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
</Project>`,
    'FX/FrameworkTests.cs': `namespace FX;
public class FrameworkTests
{
    [Xunit.Fact] public void Passes() => Xunit.Assert.Equal(2, 1 + 1);
    [Xunit.Fact] public void Fails() => Xunit.Assert.Equal(3, 1 + 1);
    [Xunit.Fact] public void Runtime() => System.Console.WriteLine(System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription);
}
`,
    // Restored but never built: Run all on them must build, discover and report (xUnit v3, xUnit v2, NUnit)
    'Unbuilt/U3/U3.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
  <ItemGroup><PackageReference Include="xunit.v3" Version="3.2.2" /><Using Include="Xunit" /></ItemGroup>
</Project>`,
    'Unbuilt/U3/V3Tests.cs': `namespace U3;
public class V3Tests
{
    [Fact] public void V3Passes() => Assert.Equal(2, 1 + 1);
    [Fact] public void V3Fails() => Assert.Equal(3, 1 + 1);
}
`,
    'Unbuilt/U2/U2.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
</Project>`,
    'Unbuilt/U2/V2Tests.cs': `namespace U2;
public class V2Tests
{
    [Xunit.Fact] public void V2Passes() => Xunit.Assert.Equal(2, 1 + 1);
    [Xunit.Fact] public void V2Fails() => Xunit.Assert.Equal(3, 1 + 1);
}
`,
    'Unbuilt/UN/UN.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.0" />
    <PackageReference Include="NUnit" Version="4.3.2" />
    <PackageReference Include="NUnit3TestAdapter" Version="5.0.0" />
  </ItemGroup>
</Project>`,
    'Unbuilt/UN/NUnitTests.cs': `namespace UN;
public class NUnitTests
{
    [NUnit.Framework.Test] public void NPasses() => NUnit.Framework.Assert.That(1 + 1, NUnit.Framework.Is.EqualTo(2));
    [NUnit.Framework.Test] public void NFails() => NUnit.Framework.Assert.That(1 + 1, NUnit.Framework.Is.EqualTo(3));
}
`,
    'MT/MultiTests.cs': `namespace MT;
public class MultiTests
{
    [Xunit.Fact] public void Runs() => Xunit.Assert.True(true);
}
`,
};

describe('Test Explorer with dotnet', () => {
    vi.setConfig({ testTimeout: 600000, hookTimeout: 600000 });
    let dir: string;

    beforeAll(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-tests-')));
        for (const [file, content] of Object.entries(projects)) {
            fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
            fs.writeFileSync(path.join(dir, file), content);
        }
    });
    afterAll(() => {
        try {
            // On Windows a dotnet build server can still hold a file of the folder for a moment
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
        } catch {
            // a leftover temp folder must not fail the suite
        }
    });

    it('builds, discovers and runs xUnit v3 and MSTest runner tests', async () => {
        if (!hasDotnet || spawnSync('dotnet', ['restore', path.join(dir, 'X3')]).status !== 0 || spawnSync('dotnet', ['restore', path.join(dir, 'MR')]).status !== 0) {
            cannotRun('dotnet or the test packages are not available');
            return;
        }
        const explorer = new TestExplorer({ projects: () => [path.join(dir, 'X3/X3.csproj'), path.join(dir, 'MR/MR.csproj')] });
        await explorer.refresh(true);

        const labels = (items: any): string[] => { const all: string[] = []; items.forEach((i: any) => all.push(i.label, ...labels(i.children))); return all; };
        expect(labels(mock.controller.items)).toEqual(expect.arrayContaining(['X3', 'X3.Math', 'MathTests', 'Adds', 'Fails', 'Positive', 'x: 1', 'MR', '1', '2']));

        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        const events = mock.runs[0].events;
        expect(events.filter((e: string) => e.startsWith('failed'))).toEqual(['failed Fails']);
        expect(events.filter((e: string) => e.startsWith('passed'))).toHaveLength(6);
        explorer.dispose();
    });

    it('Run all on restored but unbuilt projects builds, discovers, reports every result and fills the tree', async () => {
        const projectPaths = ['U3', 'U2', 'UN'].map(name => path.join(dir, 'Unbuilt', name, `${name}.csproj`));
        if (!hasDotnet || projectPaths.some(projectPath => spawnSync('dotnet', ['restore', projectPath]).status !== 0)) {
            cannotRun('dotnet or the test packages are not available');
            return;
        }
        const explorer = new TestExplorer({ projects: () => projectPaths });
        // What the Testing view does on load: no build, so nothing to discover yet
        await explorer.refresh(false);
        const projectItems = projectPaths.map(projectPath => mock.controller.items.get(projectPath));
        projectItems.forEach(item => {
            expect(item.children.size).toBe(0);
            expect(item.description).toMatch(/not built yet/i);
        });

        const run = mock.controller.profiles[mock.controller.profiles.length - 2];
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        const testRun = mock.runs[mock.runs.length - 1];
        expect(testRun.events.filter((e: string) => /^(passed|failed) /.test(e)).sort()).toEqual(
            ['failed NFails', 'failed V2Fails', 'failed V3Fails', 'passed NPasses', 'passed V2Passes', 'passed V3Passes']);

        const labels = (items: any): string[] => { const all: string[] = []; items.forEach((i: any) => all.push(i.label, ...labels(i.children))); return all; };
        expect(labels(mock.controller.items)).toEqual(expect.arrayContaining(['V3Passes', 'V3Fails', 'V2Passes', 'V2Fails', 'NPasses', 'NFails']));
        projectPaths.forEach(projectPath => expect(mock.controller.items.get(projectPath).description).toBeFalsy());
        explorer.dispose();
    });

    it('discovers and runs a multi-targeted test project on the framework of an installed runtime', async () => {
        const projectPath = path.join(dir, 'MT/MT.csproj');
        if (!hasDotnet || spawnSync('dotnet', ['restore', projectPath]).status !== 0) {
            cannotRun('dotnet or the test packages are not available');
            return;
        }
        const framework = pickTestFramework(['net472', 'net8.0', 'net10.0'], await installedRuntimeMajors());
        const project = await evaluateTestProject(projectPath, 'Debug', framework);
        expect(project).toMatchObject({ testingPlatform: false, targetFramework: framework });
        expect(project!.targetPath).toContain(`${path.sep}${framework}${path.sep}`);

        const explorer = new TestExplorer({ projects: () => [projectPath] });
        await explorer.refresh(true);
        const item = mock.controller.items.get(`${projectPath}|${framework}`);
        expect(item.error).toBeUndefined();
        const labels = (items: any): string[] => { const all: string[] = []; items.forEach((i: any) => all.push(i.label, ...labels(i.children))); return all; };
        expect(labels(item.children)).toContain('Runs');

        // This explorer's Run profile: the shared mock controller still holds the first test's
        const run = mock.controller.profiles[mock.controller.profiles.length - 2];
        await run.handler({ include: [item], exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        expect(mock.runs[mock.runs.length - 1].events).toContain('passed Runs');
        explorer.dispose();
    });

    // CI has no Mono: shown as skipped there, not as passed
    (process.platform !== 'win32' && hasMono ? it : it.skip)('runs the net472 tests of the selected framework under Mono outside Windows', async () => {
        const projectPath = path.join(dir, 'FX/FX.csproj');
        // Mono behaviour only: on Windows net472 runs natively
        if (!hasDotnet || spawnSync('dotnet', ['restore', projectPath]).status !== 0) {
            cannotRun('dotnet or the test packages are not available');
            return;
        }
        const project = await evaluateTestProject(projectPath, 'Debug', 'net472');
        expect(project).toMatchObject({ testingPlatform: false, targetFramework: 'net472', frameworkReason: 'the selected framework', netFramework: true });

        const explorer = new TestExplorer({ projects: () => [projectPath] });
        await explorer.refresh(true);
        const item = mock.controller.items.get(`${projectPath}|net472`);
        if (item.error?.includes('Could not download')) {
            explorer.dispose();
            cannotRun(`vstest.console.exe for Mono could not be downloaded: ${item.error}`);
            return;
        }
        expect(item.error).toBeUndefined();
        const labels = (items: any): string[] => { const all: string[] = []; items.forEach((i: any) => all.push(i.label, ...labels(i.children))); return all; };
        expect(labels(item.children)).toEqual(expect.arrayContaining(['Passes', 'Fails', 'Runtime']));

        const run = mock.controller.profiles[mock.controller.profiles.length - 2];
        await run.handler({ include: [item], exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        const testRun = mock.runs[mock.runs.length - 1];
        expect(testRun.events).toEqual(expect.arrayContaining(['passed Passes', 'failed Fails', 'passed Runtime']));
        expect(testRun.output.join('')).toMatch(/Mono \d/);
        explorer.dispose();
    });
});
