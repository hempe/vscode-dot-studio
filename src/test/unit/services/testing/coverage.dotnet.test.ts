// Run with Coverage with real dotnet on src/__fixtures__/code-coverage: Calc.Tests (xUnit v3 on VSTest, coverlet.collector,
// net8.0;net10.0, a .runsettings that excludes Calc.Excluded) and an xUnit v3 project on Microsoft.Testing.Platform with
// Microsoft.Testing.Extensions.CodeCoverage (its test host controller connects before the test host)
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn, spawnSync } from 'child_process';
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
        createRunProfile: (label: string, kind: number, handler: Function) => {
            const profile = { label, kind, handler };
            controller.profiles.push(profile);
            return profile;
        },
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
        TestRunProfileKind: { Run: 1, Debug: 2, Coverage: 3 },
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
import type { CoverageDeps } from '../../../../services/testing/codeCoverage/coverageDeps';
import type { CoverageReport } from '../../../../services/testing/codeCoverage/cobertura';

const mock = vscode as any;
const hasDotnet = spawnSync('dotnet', ['--version']).status === 0;
const fixture = path.join(__dirname, '../../../../__fixtures__/code-coverage');
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };

/** The real ways of coverageDeps.ts, without VS Code: dotnet test, the results folder, the files */
function realCoverage(dir: string, added: CoverageReport[]): CoverageDeps {
    let runs = 0;
    const findReports = (folder: string): string[] => fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry =>
        entry.isDirectory() ? findReports(path.join(folder, entry.name)) : /cobertura.*\.xml$/i.test(entry.name) ? [path.join(folder, entry.name)] : []);
    return {
        view: () => ({ add: (_run, report) => added.push(report), clear: () => { }, dispose: () => { } }),
        readAssets: project => fs.readFileSync(project.assetsFile ?? path.join(path.dirname(project.projectPath), 'obj', 'project.assets.json'), 'utf8'),
        solutionRunSettings: () => undefined,
        directory: () => fs.mkdtempSync(path.join(dir, `results-${++runs}-`)),
        dotnetTest: (args, cwd, output) => new Promise(resolve => {
            const child = spawn('dotnet', args, { cwd });
            child.stdout.on('data', chunk => output(String(chunk)));
            child.stderr.on('data', chunk => output(String(chunk)));
            child.on('close', resolve);
        }),
        findReports,
        readFile: file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined,
        removeDirectory: () => { /* kept for a look after a failure; the temp folder goes at the end */ },
        offerCodeCoverage: async () => 'without',
        addCodeCoverage: async () => 'not in this test',
    };
}

const lines = (report: CoverageReport, file: string) => Object.fromEntries([...(report.get(file) ?? new Map()).entries()].map(([line, coverage]) => [line, coverage.hits > 0]));

describe('Run with Coverage with dotnet', () => {
    vi.setConfig({ testTimeout: 900000, hookTimeout: 900000 });
    let dir: string;

    beforeAll(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-coverage-')));
        fs.cpSync(fixture, dir, { recursive: true, filter: source => !/[\\/](bin|obj|TestResults)$/.test(source) });
    });
    afterAll(() => {
        try {
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
        } catch {
            // a leftover temp folder must not fail the suite
        }
    });
    beforeEach(() => {
        mock.controller.items.replace([]);
        mock.controller.profiles.length = 0;
        mock.runs.length = 0;
    });

    it('coverlet.collector on net8.0 and net10.0: the reports merged as a union, the class the .runsettings excludes left out', async () => {
        const project = path.join(dir, 'Calc.Tests', 'Calc.Tests.csproj');
        if (!hasDotnet || spawnSync('dotnet', ['restore', project]).status !== 0) {
            cannotRun('dotnet or the test packages are not available');
            return;
        }
        const added: CoverageReport[] = [];
        const explorer = new TestExplorer({ projects: () => [project], coverage: realCoverage(dir, added) });
        await explorer.refresh(true);
        const coverageProfile = mock.controller.profiles.find((profile: any) => profile.kind === 3);

        await coverageProfile.handler({ include: undefined, exclude: [] }, token);

        const events: string[] = mock.runs[0].events;
        expect(events.filter(e => e.startsWith('failed') || e.startsWith('errored'))).toEqual([]);
        // 3 tests on net8.0, 4 on net10.0 (Multiplies is net10.0 only)
        expect(events.filter(e => e.startsWith('passed')).sort()).toEqual(['passed Adds', 'passed Adds', 'passed ExcludedAnswers', 'passed ExcludedAnswers', 'passed Multiplies', 'passed Subtracts', 'passed Subtracts']);
        expect(added).toHaveLength(1);
        const report = added[0];
        const calculator = path.join(dir, 'Calc', 'Calculator.cs');
        expect([...report.keys()]).toEqual([calculator]);
        // Add, Subtract and Multiply (tested on net10.0 only) covered; Divide not
        expect(lines(report, calculator)).toEqual({
            6: true, 7: true, 8: true, 11: true, 12: true, 13: true, 17: true, 18: true, 19: true,
            23: false, 24: false, 25: false, 26: false, 28: false, 29: false,
        });
        expect(report.get(calculator)!.get(24)!.branches).toEqual({ covered: 0, total: 2 });
        explorer.dispose();
    });

    it('Microsoft.Testing.Extensions.CodeCoverage on Microsoft.Testing.Platform: --coverage through the server-mode run', async () => {
        const project = path.join(dir, 'Calc.MtpTests', 'Calc.MtpTests.csproj');
        fs.mkdirSync(path.dirname(project), { recursive: true });
        fs.writeFileSync(project, `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>net10.0</TargetFramework><OutputType>Exe</OutputType><UseMicrosoftTestingPlatformRunner>true</UseMicrosoftTestingPlatformRunner><IsTestProject>true</IsTestProject></PropertyGroup>
  <ItemGroup>
    <PackageReference Include="xunit.v3.mtp-v2" Version="3.2.2" />
    <PackageReference Include="Microsoft.Testing.Extensions.CodeCoverage" Version="18.12.0" />
    <ProjectReference Include="../Calc/Calc.csproj" />
  </ItemGroup>
</Project>`);
        fs.writeFileSync(path.join(path.dirname(project), 'Tests.cs'), 'namespace Calc.MtpTests;\npublic class Tests\n{\n    [Xunit.Fact] public void Adds() => Xunit.Assert.Equal(3, Calculator.Add(1, 2));\n}\n');
        if (!hasDotnet || spawnSync('dotnet', ['restore', project]).status !== 0) {
            cannotRun('dotnet or the test packages are not available');
            return;
        }
        const added: CoverageReport[] = [];
        const explorer = new TestExplorer({ projects: () => [project], coverage: realCoverage(dir, added) });
        await explorer.refresh(true);
        const coverageProfile = mock.controller.profiles.find((profile: any) => profile.kind === 3);

        await coverageProfile.handler({ include: undefined, exclude: [] }, token);

        expect(mock.runs[0].events).toContain('passed Adds');
        expect(added).toHaveLength(1);
        const calculator = path.join(dir, 'Calc', 'Calculator.cs');
        expect(lines(added[0], calculator)).toMatchObject({ 6: true, 7: true, 8: true, 11: false, 17: false });
        explorer.dispose();
    });
});
