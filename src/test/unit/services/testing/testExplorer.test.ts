import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';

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
    const messages: string[] = [];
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
                coverage: [] as any[],
                addCoverage: (coverage: any) => { run.coverage.push(coverage); },
                end: () => events.push('end'),
                // The run's own token: VS Code's Cancel Test Run triggers it (also for a run a profile did not start)
                cancelListeners: [] as Array<() => void>,
                token: { isCancellationRequested: false, onCancellationRequested: (listener: () => void) => { run.cancelListeners.push(listener); return { dispose: () => { } }; } },
                cancel: () => { run.token.isCancellationRequested = true; run.cancelListeners.forEach(listener => listener()); },
            };
            runs.push(run);
            return run;
        },
        dispose: () => { },
    };
    const disposable = { dispose: () => { } };
    const statusItems: any[] = [];
    const createStatusBarItem = (id: string) => {
        const item: any = {
            id, texts: [] as string[], visible: false, disposed: false,
            set text(value: string) { item.texts.push(value); }, get text() { return item.texts.at(-1); },
            show() { item.visible = true; }, hide() { item.visible = false; }, dispose() { item.disposed = true; item.visible = false; },
        };
        statusItems.push(item);
        return item;
    };
    return {
        controller, runs, TestMessage, statusItems,
        StatusBarAlignment: { Left: 1, Right: 2 },
        tests: { createTestController: () => controller },
        TestRunProfileKind: { Run: 1, Debug: 2, Coverage: 3 },
        Uri: { file: (p: string) => ({ fsPath: require('path').normalize(p) }) },
        Range: class { constructor(public startLine: number, public startCharacter: number, public endLine: number, public endCharacter: number) { } },
        Location: class { constructor(public uri: unknown, public range: unknown) { } },
        tasks: { onDidEndTaskProcess: () => disposable },
        debug: { onDidStartDebugSession: () => disposable },
        workspace: { workspaceFolders: undefined, saveAll: async () => true },
        commands: { executeCommand: async () => undefined },
        window: { showInformationMessage: async (message: string) => { messages.push(message); }, showErrorMessage: async (message: string) => { messages.push(message); }, createStatusBarItem },
        messages,
        TestRunRequest: class { constructor(public include?: any[], public exclude?: any[]) { } },
        CancellationTokenSource: class {
            token = { isCancellationRequested: false, onCancellationRequested: () => disposable };
            dispose() { }
        },
    };
}, { virtual: true });

import * as vscode from 'vscode';
import { waitFor } from '@testing-library/react';
import { NOT_BUILT, TestExplorer } from '../../../../services/testing/testExplorer';
import { frame, MessageReader } from '../../../../services/testing/testingPlatformClient';
import { replay as replayVsTest } from './vstestReplay';
import { DEFAULT_RUN_SETTINGS } from '../../../../services/testing/runSettings';
import { ProjectReadError } from '../../../../services/testing/testProjects';
import { clrDebuggerMissing, monoDebugUnsupported } from '../../../../services/testing/monoVsTest';

const recording = fs.readFileSync(path.join(__dirname, '../../../../__fixtures__/testing-platform/X3.jsonl'), 'utf8')
    .split('\n').filter(Boolean).map(line => JSON.parse(line));

/** Plays the recorded xUnit v3 app: discovery updates for discoverTests, result updates for runTests */
async function replayApp(args: string[], discovers = true) {
    const socket = net.connect(Number(args[args.indexOf('--client-port') + 1]), '127.0.0.1');
    const reader = new MessageReader();
    const updates = recording.filter(m => m.method === 'testing/testUpdates/tests' && m.params.changes);
    const discovered = updates.filter(m => m.params.changes[0].node['execution-state'] === 'discovered');
    socket.on('data', chunk => {
        for (const message of reader.push(chunk as Buffer) as any[]) {
            const reply = (result: unknown) => socket.write(frame({ jsonrpc: '2.0', id: message.id, result }));
            if (message.method === 'initialize') reply(recording[0].result);
            if (message.method === 'testing/discoverTests') { if (discovers) discovered.forEach(m => socket.write(frame(m))); reply({}); }
            if (message.method === 'testing/runTests') { updates.filter(m => !discovered.includes(m)).forEach(m => socket.write(frame(m))); reply({ attachments: [] }); }
            if (message.method === 'exit') socket.end();
        }
    });
    return { kill: () => socket.destroy(), output: () => '' };
}

/** A test app that discovers `discovered` and answers a run with `results` (Microsoft.Testing.Platform nodes) */
async function scriptedApp(args: string[], discovered: object[], results: object[]) {
    const socket = net.connect(Number(args[args.indexOf('--client-port') + 1]), '127.0.0.1');
    const reader = new MessageReader();
    const updates = (nodes: object[]) => frame({ jsonrpc: '2.0', method: 'testing/testUpdates/tests', params: { runId: 'r', changes: nodes.map(node => ({ node })) } });
    socket.on('data', chunk => {
        for (const message of reader.push(chunk as Buffer) as any[]) {
            const reply = (result: unknown) => socket.write(frame({ jsonrpc: '2.0', id: message.id, result }));
            if (message.method === 'initialize') reply(recording[0].result);
            if (message.method === 'testing/discoverTests') { socket.write(updates(discovered)); reply({}); }
            if (message.method === 'testing/runTests') { socket.write(updates(results)); reply({ attachments: [] }); }
            if (message.method === 'exit') socket.end();
        }
    });
    return { kill: () => socket.destroy(), output: () => '' };
}

const mock = vscode as any;
const projectPath = '/repo/X3/X3.csproj';
const native = (p: string) => path.normalize(p);

function explorer(overrides: Record<string, unknown> = {}) {
    return new TestExplorer({
        projects: () => [projectPath, '/repo/Lib/Lib.csproj'],
        readProject: p => p === projectPath ? '<Project><ItemGroup><PackageReference Include="xunit.v3" /></ItemGroup></Project>' : '<Project />',
        frameworks: async () => [],
        evaluate: async p => ({ projectPath: p, targetPath: '/repo/X3/bin/Debug/net10.0/X3.dll', testingPlatform: true }),
        build: async () => true,
        start: async (_project, args) => replayApp(args),
        modified: () => 1,
        documentSymbols: async () => undefined,
        readSource: (file: string) => native(file) === native('/repo/X3/MathTests.cs') ? MATH_TESTS : undefined,
        ...overrides,
    });
}

/** The source of the recorded X3 tests: the class on line 3, its tests on lines 4 to 6 */
const MATH_TESTS = ['namespace X3.Math;', '', 'public class MathTests {', '    [Fact] public void Adds() { }', '    [Fact] public void Fails() { }', '    [Theory] public void Positive(int x) { }', '}'].join('\n');

const outline = (items: any, indent = ''): string[] => {
    const lines: string[] = [];
    items.forEach((item: any) => lines.push(`${indent}${item.label}${item.range ? ` :${item.range.startLine + 1}` : ''}`, ...outline(item.children, indent + '  ')));
    return lines;
};

describe('TestExplorer', () => {
    beforeEach(() => {
        mock.controller.items.replace([]);
        mock.controller.profiles.length = 0;
        mock.runs.length = 0;
        mock.messages.length = 0;
        mock.statusItems.length = 0;
    });

    it('shows the discovered tests of test projects only', async () => {
        await explorer().refresh(false);
        expect(outline(mock.controller.items)).toEqual([
            'X3',
            '  X3.Math',
            '    MathTests :3',
            '      Adds :4',
            '      Fails :5',
            '      Positive :6',
            '        x: 1 :6',
            '        x: 2 :6',
        ]);
    });

    it('gives a class the line of its declaration, not of its first test (one glyph each in the gutter)', async () => {
        await explorer({ documentSymbols: async () => [{ name: 'MathTests', kind: 4, range: { start: { line: 1 }, end: { line: 7 } }, selectionRange: { start: { line: 1 } }, children: [] }] }).refresh(false);
        expect(outline(mock.controller.items)).toContain('    MathTests :2');
    });

    it('gives a class no line when its declaration is not found, or is on a line of its tests', async () => {
        await explorer({ readSource: () => 'public class Other { }' }).refresh(false);
        expect(outline(mock.controller.items)).toContain('    MathTests');

        await explorer({ readSource: () => ['', '', '', 'public class MathTests { [Fact] public void Adds() { }', '}'].join('\n') }).refresh(false);
        expect(outline(mock.controller.items)).toContain('    MathTests');
        expect(outline(mock.controller.items)).toContain('      Adds :4');
    });

    it('puts the tests in their file as the solution is open, when the PDB names its real path (a linked folder, #190)', async () => {
        const spelled: string[] = [];
        const pathSpeller = () => (fsPath: string) => { spelled.push(fsPath); return fsPath.replace('/repo/', '/link/'); };
        const read: string[] = [];
        await explorer({ pathSpeller, readSource: (file: string) => { read.push(native(file)); return MATH_TESTS; } }).refresh(false);
        const files = new Set<string>();
        const collect = (items: any) => items.forEach((item: any) => { if (item.uri && item.label !== 'X3') files.add(item.uri.fsPath); collect(item.children); });
        collect(mock.controller.items);
        expect([...files]).toEqual([native('/link/X3/MathTests.cs')]);
        expect(read).toEqual([native('/link/X3/MathTests.cs')]);
    });

    it('does not keep the test items of earlier discoveries (review A5-1)', async () => {
        let time = 1;
        const testExplorer = explorer({ modified: () => time++ });
        await testExplorer.refresh(false);
        const size = () => (testExplorer as any).nodes.size;
        const afterFirst = size();
        expect(afterFirst).toBeGreaterThan(0);

        for (let i = 0; i < 5; i++) {
            await testExplorer.refresh(false);
        }

        expect(size()).toBe(afterFirst);
    });

    it('does not keep the test items of a project item replaced after a configuration switch (long-day check, 2026-12-25)', async () => {
        // Release and back to Debug: the build output moves (another targetPath), the project's item is made anew each time and the old
        // item's tests stayed in the map for good (33 items more a round in the long-day check)
        let configuration = 'Debug';
        let time = 1;
        const testExplorer = explorer({
            modified: () => time++,
            projectBuild: () => ({ configuration, platform: 'Any CPU' }),
            evaluate: async (p: string, c: string) => ({ projectPath: p, targetPath: `/repo/X3/bin/${c}/net10.0/X3.dll`, testingPlatform: true }),
        });
        await testExplorer.refresh(false);
        const size = () => (testExplorer as any).nodes.size;
        const afterFirst = size();
        expect(afterFirst).toBeGreaterThan(0);

        for (let i = 0; i < 3; i++) {
            configuration = 'Release';
            await testExplorer.refresh(false);
            configuration = 'Debug';
            await testExplorer.refresh(false);
        }

        expect(size()).toBe(afterFirst);
    });

    it('runs tests and reports results with messages and locations', async () => {
        await explorer().refresh(false);
        const project = mock.controller.items.get(projectPath);
        const [run] = mock.controller.profiles;

        await run.handler({ include: [project], exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });

        const [testRun] = mock.runs;
        expect(testRun.events).toEqual(expect.arrayContaining(['started Adds', 'passed Adds', 'failed Fails', 'passed x: 1', 'passed x: 2']));
        expect(testRun.events.at(-1)).toBe('end');
        const message = testRun.messages.get('Fails');
        expect(message.message).toMatch(/^Assert.Equal\(\) Failure: Values differ[\s\S]*at X3.Math.MathTests.Fails\(\)/);
        expect(message.location.range.startLine).toBe(4);
    });

    it('runs a single test whose project the run\'s build changed (discovered again, its items made anew), not skipping it', async () => {
        // Run Test after an edit: the build writes a new test app, the run discovers it again and the tree's items are new ones; the
        // test asked for is the new item of the same id (chain step 6.6: the run ended with the test "skipped" and no result)
        let time = 1;
        const testExplorer = explorer({ modified: () => time });
        await testExplorer.refresh(false);
        const find = (items: any, label: string): any => {
            let found: any;
            items.forEach((item: any) => { found ??= item.label === label ? item : find(item.children, label); });
            return found;
        };
        const adds = find(mock.controller.items, 'Adds');
        time = 2;
        const [run] = mock.controller.profiles;

        await run.handler({ include: [adds], exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });

        const [testRun] = mock.runs;
        expect(testRun.events).toContain('passed Adds');
    });

    it('names the row in the message of a theory row found at run time (#187: xUnit reports it with the theory\'s id)', async () => {
        const node = (name: string, state: string, extra: object = {}) => ({ uid: 'h', 'display-name': `X3.Math.MathTests.${name}`, 'node-type': 'action', 'execution-state': state,
            'location.type': 'X3.Math.MathTests', 'location.method': 'HasArea(X3.Shape)', 'location.file': '/repo/X3/MathTests.cs', 'location.line-start': 6, ...extra });
        const tests = explorer({ start: async (_project: unknown, args: string[]) => scriptedApp(args,
            [node('HasArea', 'discovered')],
            [node('HasArea(shape: Shape -1)', 'in-progress'), node('HasArea(shape: Shape -1)', 'failed', { 'error.message': 'Assert.True() Failure' }),
                node('HasArea(shape: Shape 2)', 'in-progress'), node('HasArea(shape: Shape 2)', 'passed')]) });
        await tests.refresh(false);
        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });

        const [testRun] = mock.runs;
        expect(testRun.events).toEqual(expect.arrayContaining(['failed HasArea', 'passed HasArea']));
        expect(testRun.messages.get('HasArea').message).toBe('HasArea(shape: Shape -1): Assert.True() Failure');
    });

    it('leaves the message of a test as it is when the result has the test\'s own name', async () => {
        await explorer().refresh(false);
        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        expect(mock.runs[0].messages.get('Fails').message).toMatch(/^Assert.Equal\(\) Failure/);
    });

    describe('the time estimate in the status bar', () => {
        const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };
        const durationStore = () => {
            let value: unknown;
            const saved: any[] = [];
            return { saved, get: () => value, update: (next: unknown) => { value = next; saved.push(next); } };
        };
        const texts = (item: any) => item.texts.map((text: string) => text.replace(/^\$\(loading~spin\) /, ''));

        it('counts the results of a run, gone at its end, which stores the durations', async () => {
            const durations = durationStore();
            await explorer({ durations }).refresh(false);
            const [run] = mock.controller.profiles;

            await run.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            const [item] = mock.statusItems;
            expect(texts(item)[0]).toMatch(/^Tests: 0\/\d+ · estimating…$/);
            expect(texts(item)).toContainEqual(expect.stringMatching(/^Tests: [1-9]\d*\/\d+ · /));
            expect(item.disposed).toBe(true);
            expect(durations.saved).toHaveLength(1);
            expect(Object.keys(durations.saved[0].tests).length).toBeGreaterThan(2);
        });

        it('estimates the next run from the durations of the last one', async () => {
            const durations = durationStore();
            await explorer({ durations }).refresh(false);
            const [run] = mock.controller.profiles;
            await run.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            await run.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(texts(mock.statusItems[1])[0]).toMatch(/^Tests: 0\/\d+ · less than a minute left$/);
            expect(durations.saved[1].run).toBe(2);
        });

        it('is not shown for Debug (a breakpoint is no test time)', async () => {
            const durations = durationStore();
            await explorer({ durations, start: async (_project: unknown, args: string[]) => replayApp(args) }).refresh(false);
            const [, debug] = mock.controller.profiles;

            await debug.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(mock.statusItems).toEqual([]);
            expect(durations.saved).toEqual([]);
        });
    });

    it('saves open edits before it builds, once per run, as Visual Studio does (their #329)', async () => {
        const order: string[] = [];
        const tests = explorer({ saveAll: async () => { order.push('save'); }, build: async () => { order.push('build'); return true; } });
        await tests.refresh(false);
        order.length = 0;
        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        expect(order[0]).toBe('save');
        expect(order.filter(step => step === 'save')).toHaveLength(1);
        expect(order).toContain('build');
    });

    it('marks the tests errored when the build fails', async () => {
        const tests = explorer({ build: async () => false });
        await tests.refresh(false);
        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        expect(mock.runs[0].events).toContain('errored Adds');
        expect(mock.runs[0].messages.get('Adds').message).toBe('Build failed');
    });

    it('puts the errors of a failed build into the message, since no Problems panel has them (review A5-11)', async () => {
        const tests = explorer({ build: async (_p: string, _c: string, output: (text: string) => void) => { output('Restoring...\n/w/X.csproj : error NU1301: Unable to load the service index [/w/X.csproj]\n'); return false; } });
        await tests.refresh(false);
        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
        expect(mock.runs[0].messages.get('Adds').message).toBe('Build failed:\n/w/X.csproj : error NU1301: Unable to load the service index [/w/X.csproj]');
    });

    it('hands the build a signal that Cancel triggers, and runs nothing after it (review A5-11)', async () => {
        let signal: AbortSignal | undefined;
        let cancel = () => { };
        const token = { isCancellationRequested: false, onCancellationRequested: (listener: () => void) => { cancel = listener; return { dispose: () => { } }; } };
        const tests = explorer({ build: async (_p: string, _c: string, _o: unknown, _f: unknown, s: AbortSignal) => { signal = s; token.isCancellationRequested = true; cancel(); return false; } });
        await tests.refresh(false);
        const [run] = mock.controller.profiles;
        await run.handler({ include: undefined, exclude: [] }, token);
        expect(signal?.aborted).toBe(true);
        expect(mock.runs[0].events.filter((event: string) => event.startsWith('errored'))).toEqual([]);
    });

    it('leaves VSTest projects out', async () => {
        await explorer({ evaluate: async (p: string) => ({ projectPath: p, targetPath: '/t.dll', testingPlatform: false }) }).refresh(false);
        expect(mock.controller.items.size).toBe(0);
    });

    describe('Run all before the tests are known', () => {
        const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };
        const passedOrFailed = (run: any) => run.events.filter((event: string) => /^(passed|failed) /.test(event)).sort();

        it('says a project that was never built is not built yet, then builds, discovers and runs it', async () => {
            let modified: number | undefined;
            await explorer({ build: async () => { modified = 1; return true; }, modified: () => modified }).refresh(false);
            const project = mock.controller.items.get(projectPath);
            expect(project.children.size).toBe(0);
            expect(project.description).toBe(NOT_BUILT);

            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, token);

            expect(passedOrFailed(mock.runs[0])).toEqual(['failed Fails', 'passed Adds', 'passed x: 1', 'passed x: 2']);
            expect(mock.runs[0].events).toContain('enqueued Adds');
            expect(project.description).toBe(''); // undefined would leave "not built yet" showing
            expect(outline(mock.controller.items)).toContain('      Adds :4');
        });

        it('takes what MSBuild says after the first restore: a fresh clone evaluates without the test packages\' props', async () => {
            let restored = false;
            let modified: number | undefined;
            const evaluate = async (p: string) => restored
                ? { projectPath: p, targetPath: '/repo/X3/bin/Debug/net10.0/X3.dll', testingPlatform: true }
                : { projectPath: p, targetPath: '/repo/X3/bin/Debug/net10.0/X3.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll', notRestored: true as const };
            await explorer({ evaluate, build: async () => { restored = true; modified = 1; return true; }, modified: () => modified }).refresh(false);
            expect(mock.controller.items.get(projectPath).description).toBe(NOT_BUILT);

            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, token);

            // Run as the Microsoft.Testing.Platform app it is, not through VSTest
            expect(passedOrFailed(mock.runs[0])).toEqual(['failed Fails', 'passed Adds', 'passed x: 1', 'passed x: 2']);
        });

        it('waits for the refresh in progress, so every test project runs', async () => {
            const other = '/repo/Y3/Y3.csproj';
            const evaluating: string[] = [];
            const tests = explorer({
                projects: () => [projectPath, other],
                readProject: () => '<Project><ItemGroup><PackageReference Include="xunit.v3" /></ItemGroup></Project>',
                evaluate: async (p: string) => {
                    evaluating.push(p);
                    if (p === other) {
                        await new Promise(resolve => setTimeout(resolve, 50)); // deliberate: the slow evaluation the run has to wait for
                    }
                    return { projectPath: p, targetPath: p.replace('.csproj', '.dll'), testingPlatform: true };
                },
            });
            void tests.refresh(false);
            // the refresh is under way: it evaluates the slow project
            await waitFor(() => expect(evaluating).toContain(other));

            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, token);

            expect(mock.runs[0].events.filter((event: string) => event === 'passed Adds')).toHaveLength(2);
        });

        it('discovers again when results arrive for tests the tree does not have', async () => {
            let discovers = false;
            const tests = explorer({ start: async (_project: unknown, args: string[]) => replayApp(args, discovers) });
            await tests.refresh(false);
            expect(mock.controller.items.get(projectPath).children.size).toBe(0);

            discovers = true;
            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, token);

            expect(passedOrFailed(mock.runs[0])).toEqual(['failed Fails', 'passed Adds', 'passed x: 1', 'passed x: 2']);
            expect(outline(mock.controller.items)).toContain('      Adds :4');
        });

        it('says in the run output how many results have no test rather than dropping them', async () => {
            const tests = explorer({ start: async (_project: unknown, args: string[]) => replayApp(args, false) });
            await tests.refresh(false);

            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, token);

            expect(passedOrFailed(mock.runs[0])).toEqual([]);
            expect(mock.runs[0].output.join('')).toMatch(/\d+ result\(s\) of X3\.csproj could not be matched to a test in the Testing view: .*Adds/);
        });
    });

    describe('run settings (RunSettingsFilePath)', () => {
        const team = '<RunSettings><RunConfiguration><MaxCpuCount>0</MaxCpuCount><EnvironmentVariables><TEAM_VAR>yes</TEAM_VAR></EnvironmentVariables></RunConfiguration>'
            + '<TestRunParameters><Parameter name="Env" value="team" /></TestRunParameters><DataCollectionRunSettings><DataCollectors /></DataCollectionRunSettings></RunSettings>';
        const withSettings = async (p: string) => ({ projectPath: p, targetPath: '/repo/X3/bin/Debug/net10.0/X3.dll', testingPlatform: true, runSettingsPath: '/repo/team.runsettings' });
        const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };

        it('gives a Microsoft.Testing.Platform app with the VSTest bridge the settings (--settings) and their environment variables', async () => {
            const starts: { args: string[]; environment: Record<string, string> }[] = [];
            const written: string[] = [];
            const tests = explorer({
                evaluate: withSettings,
                hasVsTestBridge: () => true,
                readRunSettings: (file: string) => file === '/repo/team.runsettings' ? team : undefined,
                writeRunSettings: (content: string) => { written.push(content); return '/tmp/shinobi-1.runsettings'; },
                start: async (_project: unknown, args: string[], _debug: boolean, environment: Record<string, string>) => { starts.push({ args, environment }); return replayApp(args); },
            });
            await tests.refresh(false);
            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, token);

            expect(starts).toHaveLength(2);
            for (const start of starts) {
                expect(start.args.slice(-2)).toEqual(['--settings', '/tmp/shinobi-1.runsettings']);
                expect(start.environment).toEqual({ TEAM_VAR: 'yes' });
            }
            expect(written[0]).toContain('<Parameter name="Env" value="team" />');
            expect(written[0]).not.toContain('EnvironmentVariables');
            expect(written[0]).not.toContain('DataCollectionRunSettings');
            expect(mock.runs[0].events).toContain('passed Adds');
        });

        it('starts apps without the VSTest bridge (xUnit v3, TUnit: they refuse --settings) as before', async () => {
            const starts: { args: string[]; environment: Record<string, string> }[] = [];
            const tests = explorer({
                evaluate: withSettings,
                hasVsTestBridge: () => false,
                readRunSettings: () => team,
                start: async (_project: unknown, args: string[], _debug: boolean, environment: Record<string, string>) => { starts.push({ args, environment }); return replayApp(args); },
            });
            await tests.refresh(false);
            expect(starts).toHaveLength(1);
            expect(starts[0].args).not.toContain('--settings');
            expect(starts[0].environment).toEqual({});
        });
    });

    describe('the configuration and platform the solution builds a test project in (Configuration Manager, #148)', () => {
        it('evaluates and builds each project in what the grid maps it to, not the active solution configuration', async () => {
            const evaluated: string[] = [];
            const built: string[] = [];
            const tests = explorer({
                projectBuild: () => ({ configuration: 'Release', platform: 'x64' }),
                evaluate: async (p: string, c: string, _f?: string, platform?: string) => { evaluated.push(`${c}|${platform}`); return { projectPath: p, targetPath: `/repo/X3/bin/x64/${c}/net10.0/X3.dll`, testingPlatform: true }; },
                build: async (_p: string, c: string, _o: unknown, _f: unknown, _s: unknown, platform?: string) => { built.push(`${c}|${platform}`); return true; },
            });
            await tests.refresh(true);
            expect(evaluated).toEqual(['Release|x64']);
            expect(built).toEqual(['Release|x64']);

            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
            expect(built).toEqual(['Release|x64', 'Release|x64']);
        });

        it('evaluates a project again when the grid maps it elsewhere, also when only the solution file changed', async () => {
            let target = { configuration: 'Debug', platform: 'Any CPU' };
            const evaluated: string[] = [];
            const tests = explorer({
                projectBuild: () => target,
                evaluate: async (p: string, c: string) => { evaluated.push(c); return { projectPath: p, targetPath: `/repo/X3/bin/${c}/net10.0/X3.dll`, testingPlatform: true }; },
            });
            await tests.refresh(false);
            await tests.refresh(false, new Set());
            expect(evaluated).toEqual(['Debug']);

            target = { configuration: 'Release', platform: 'Any CPU' };
            await tests.refresh(false, new Set());
            expect(evaluated).toEqual(['Debug', 'Release']);
        });

        it('a run after the grid changed runs the test app of the new configuration', async () => {
            let target = { configuration: 'Debug', platform: 'Any CPU' };
            const started: string[] = [];
            const tests = explorer({
                projectBuild: () => target,
                evaluate: async (p: string, c: string) => ({ projectPath: p, targetPath: `/repo/X3/bin/${c}/net10.0/X3.dll`, testingPlatform: true }),
                start: async (project: { targetPath: string }, args: string[]) => { started.push(project.targetPath); return replayApp(args); },
            });
            await tests.refresh(false);
            target = { configuration: 'Release', platform: 'Any CPU' };
            const [run] = mock.controller.profiles;
            await run.handler({ include: undefined, exclude: [] }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) });
            expect(started[started.length - 1]).toBe('/repo/X3/bin/Release/net10.0/X3.dll');
        });
    });

    describe('running the tests of a Solution Explorer node', () => {
        const ran = () => mock.runs[0].events.filter((event: string) => event.startsWith('passed') || event.startsWith('failed')).sort();
        const all = ['failed Fails', 'passed Adds', 'passed x: 1', 'passed x: 2'];

        it('runs a whole test project', async () => {
            await explorer().runTestsAt(native(projectPath), false);
            expect(ran()).toEqual(all);
        });

        it('runs the tests in a file or folder', async () => {
            await explorer().runTestsAt(native('/repo/X3/MathTests.cs'), false);
            expect(ran()).toEqual(all);

            mock.runs.length = 0;
            await explorer().runTestsAt(native('/repo/X3'), false);
            expect(ran()).toEqual(all);
        });

        it('runs every test project for the solution', async () => {
            await explorer().runTestsAt(native('/repo/X.slnx'), false);
            expect(ran()).toEqual(all);
        });

        it('builds and discovers first when the tests are not known yet', async () => {
            const built: string[] = [];
            let modified: number | undefined;
            const tests = explorer({
                build: async (p: string) => { built.push(p); modified = 1; return true; },
                modified: () => modified,
            });

            await tests.runTestsAt(native('/repo/X3/MathTests.cs'), false);

            expect(built).toContain(projectPath);
            expect(ran()).toEqual(all);
        });

        it('stops at the Testing view\'s Cancel, which cancels the run itself (#147)', async () => {
            let signal: AbortSignal | undefined;
            const tests = explorer({ build: async (_p: string, _c: string, _o: unknown, _f: unknown, s: AbortSignal) => { signal = s; mock.runs[0].cancel(); return false; } });
            await tests.refresh(false);
            await tests.runTestsAt(native(projectPath), false);
            expect(signal?.aborted).toBe(true);
            expect(mock.runs[0].events.filter((event: string) => /^(passed|failed|errored)/.test(event))).toEqual([]);
        });

        it('says so when there are no tests', async () => {
            await explorer().runTestsAt(native('/repo/X3/Helpers'), false);
            expect(mock.runs).toEqual([]);
            expect(mock.messages).toEqual(['No tests found in Helpers.']);
        });
    });

    describe('classic VSTest projects (xUnit v2, NUnit and MSTest with their VSTest adapters)', () => {
        const xunit2 = '/repo/tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj';
        const nunit = '/repo/tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj';
        const vstestExplorer = (session: string, overrides: Record<string, unknown> = {}) => explorer({
            projects: () => [xunit2, nunit],
            readProject: () => '<Project><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" /></ItemGroup></Project>',
            evaluate: async (p: string) => ({
                projectPath: p,
                targetPath: p.replace(/[^/]+\.csproj$/, `bin/Debug/net10.0/${path.basename(p, '.csproj')}.dll`),
                testingPlatform: false,
                vstestConsolePath: '/sdk/vstest.console.dll',
            }),
            startVsTest: async (project: any, port: number) => replayVsTest(project.projectPath === nunit ? session.replace('XUnit2', 'NUnit') : session)(port),
            ...overrides,
        });
        const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };

        it('shows their tests like the Microsoft.Testing.Platform ones', async () => {
            await vstestExplorer('XUnit2Tests-discover').refresh(false);

            expect(outline(mock.controller.items)).toEqual([
                'Shop.Core.XUnit2Tests',
                '  Shop.Core.XUnit2Tests.Pricing',
                '    BulkDiscountTests',
                '      NoDiscountBelowTen :10',
                '      FailsOnPurpose :16',
                '      TenPercentFromTen :24',
                '        quantity: 10, expected: 10 :24',
                '        quantity: 20, expected: 20 :24',
                'Shop.Core.NUnitTests',
                '  Shop.Core.NUnitTests.Orders',
                '    OrderTests',
                '      CountsQuantities :25',
                '        1 :25',
                '        3 :25',
                '      FailsOnPurpose :18',
                '      SumsTheLines :10',
            ]);
        });

        it('says on the project why discovery found nothing (#46: a framework without its runtime)', async () => {
            await vstestExplorer('XUnit2Tests-discover', {
                startVsTest: async (project: any, port: number) => replayVsTest(project.projectPath === nunit ? 'MissingRuntime-discover' : 'XUnit2Tests-discover')(port),
            }).refresh(false);

            // The missing runtime is named plainly (#9), instead of the test host's own text
            expect(mock.controller.items.get(nunit).error).toBe('net9.0: the .NET 9.0 runtime is not installed');
            expect(mock.controller.items.get(nunit).children.size).toBe(0);
            expect(mock.controller.items.get(xunit2).error).toBeUndefined();
            // Also on the row itself: VS Code shows the error of an item already in the tree, without children, only once the tree is
            // drawn again (a run, Clear All Results); until then the row said nothing (the 1.4 gate, check-multi-target-tests.mjs)
            expect(mock.controller.items.get(nunit).description).toBe('net9.0: the .NET 9.0 runtime is not installed');
            expect(mock.controller.items.get(xunit2).description).toBe('');
        });

        it('puts the first line of any other discovery error on the row', async () => {
            await vstestExplorer('XUnit2Tests-discover', {
                startVsTest: async (project: any, port: number) => {
                    if (project.projectPath === nunit) {
                        throw new Error('\nThe test host crashed.\nStack trace follows');
                    }
                    return replayVsTest('XUnit2Tests-discover')(port);
                },
            }).refresh(false);

            expect(mock.controller.items.get(nunit).error).toBe('Discovering tests failed: \nThe test host crashed.\nStack trace follows');
            expect(mock.controller.items.get(nunit).description).toBe('Discovering tests failed: The test host crashed.');
            expect(mock.controller.items.get(xunit2).description).toBe('');
        });

        it('errors only the projects without results when a host the run can\'t match to a project misses its runtime (older hosts name no App)', async () => {
            const tests = vstestExplorer('XUnit2Tests-discover');
            await tests.refresh(false);
            const { encode, VsTestReader } = (await import('../../../../services/testing/vstestClient'));
            const { recording } = (await import('./vstestReplay'));
            const execution = recording('XUnit2Tests-run').filter((m: any) => m.MessageType.startsWith('TestExecution.'));
            // One session for both: xUnit's host runs its tests, NUnit's host (net9.0) does not start and says so without an App line
            (tests as any).deps.startVsTest = async (_project: unknown, port: number) => {
                const socket = net.connect(port, '127.0.0.1');
                const reader = new VsTestReader();
                const say = (message: unknown) => socket.write(encode(message));
                socket.on('connect', () => say({ MessageType: 'TestSession.Connected', Payload: null }));
                socket.on('data', (chunk: Buffer) => {
                    for (const message of reader.push(chunk) as any[]) {
                        if (message.MessageType === 'ProtocolVersion') say({ MessageType: 'ProtocolVersion', Payload: 7 });
                        if (message.MessageType.startsWith('TestExecution.') && !message.MessageType.endsWith('Callback')) {
                            say({ MessageType: 'TestSession.Message', Payload: { MessageLevel: 2, Message: "Testhost process exited with error: The framework 'Microsoft.NETCore.App', version '9.0.0' (x64) was not found." } });
                            execution.forEach(say);
                        }
                        if (message.MessageType === 'TestSession.Terminate') socket.end();
                    }
                });
                return { kill: () => socket.destroy(), output: () => '' };
            };
            const [run] = mock.controller.profiles;

            await run.handler({ include: [mock.controller.items.get(xunit2), mock.controller.items.get(nunit)], exclude: [] }, token);

            const [testRun] = mock.runs;
            expect(testRun.events).toContain('passed NoDiscountBelowTen');
            expect(testRun.events).not.toContain('errored NoDiscountBelowTen');
            expect(testRun.events).toContain('errored SumsTheLines');
            expect(testRun.messages.get('SumsTheLines').message).toBe('net9.0: the .NET 9.0 runtime is not installed');
        });

        it('runs them and reports the results', async () => {
            const tests = vstestExplorer('XUnit2Tests-discover');
            await tests.refresh(false);
            (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('XUnit2Tests-run')(port);
            const [run] = mock.controller.profiles;

            await run.handler({ include: [mock.controller.items.get(xunit2)], exclude: [] }, token);

            const [testRun] = mock.runs;
            expect(testRun.events).toEqual(expect.arrayContaining(['passed NoDiscountBelowTen', 'failed FailsOnPurpose', 'passed quantity: 10, expected: 10', 'passed quantity: 20, expected: 20']));
            expect(testRun.messages.get('FailsOnPurpose').message).toMatch(/^Assert.Equal\(\) Failure[\s\S]*BulkDiscountTests.cs:line 17/);
            expect(testRun.messages.get('FailsOnPurpose').location.range.startLine).toBe(15);
        });

        it('holds the time estimate back while they run (their results come in batches)', async () => {
            const tests = vstestExplorer('XUnit2Tests-discover');
            await tests.refresh(false);
            (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('XUnit2Tests-run')(port);
            const [run] = mock.controller.profiles;

            await run.handler({ include: [mock.controller.items.get(xunit2)], exclude: [] }, token);

            const [item] = mock.statusItems;
            expect(item.texts.map((text: string) => text.replace(/^\$\(loading~spin\) /, ''))).toContainEqual(expect.stringMatching(/^Tests: \d+\/\d+ · running…$/));
            expect(item.disposed).toBe(true);
        });

        it('runs a test of the framework asked for when the frameworks\' test cases have the same id (xUnit v2 leaves the folder out of it)', async () => {
            // #69, the 1.4 gate (check-multi-target-tests.mjs): Debug Test on Adds (net8.0) started the net9.0 test host, whose test case,
            // discovered last, had replaced net8.0's under their common id
            const targetPath = (framework: string) => `/repo/tests/Shop.Core.NUnitTests/bin/Debug/${framework}/Shop.Core.NUnitTests.dll`;
            const ofFramework = (framework: string) => (message: any) => message.MessageType.startsWith('TestDiscovery.')
                ? JSON.parse(JSON.stringify(message).replace(/"Source":"[^"]*"/g, `"Source":"${targetPath(framework)}"`))
                : message;
            const tests = vstestExplorer('NUnitTests-discover', {
                projects: () => [nunit],
                frameworks: async () => ['net8.0', 'net10.0'],
                evaluate: async (p: string, _c: string, framework: string) => ({ projectPath: p, targetPath: targetPath(framework), testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll', targetFramework: framework }),
                startVsTest: async (project: any, port: number) => replayVsTest('NUnitTests-discover', [], ofFramework(project.targetFramework))(port),
            });
            await tests.refresh(false);
            const sent: any[] = [];
            (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('NUnitTests-run', sent)(port);
            let net8: any;
            mock.controller.items.forEach((item: any) => { if (item.label.endsWith('(net8.0)')) net8 = item; });
            const orderTests = net8.children.get('namespace:Shop.Core.NUnitTests.Orders').children.get('class:Shop.Core.NUnitTests.Orders.OrderTests');
            const [run] = mock.controller.profiles;

            await run.handler({ include: [orderTests.children.get('6c9c8c82-38ae-7f87-8c24-0a264044ae98')], exclude: [] }, token);

            const request = sent.find(m => m.MessageType === 'TestExecution.RunAllWithDefaultHost');
            expect(request.Payload.TestCases.map((test: any) => test.Source)).toEqual([targetPath('net8.0')]);
        });

        it('runs the selected tests only, passing VSTest their test cases', async () => {
            const tests = vstestExplorer('NUnitTests-discover');
            await tests.refresh(false);
            const sent: any[] = [];
            (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('NUnitTests-run', sent)(port);
            const orderTests = mock.controller.items.get(nunit).children.get('namespace:Shop.Core.NUnitTests.Orders').children.get('class:Shop.Core.NUnitTests.Orders.OrderTests');
            const [run] = mock.controller.profiles;

            await run.handler({ include: [orderTests.children.get('6c9c8c82-38ae-7f87-8c24-0a264044ae98')], exclude: [] }, token);

            const request = sent.find(m => m.MessageType === 'TestExecution.RunAllWithDefaultHost');
            expect(request.Payload.TestCases.map((test: any) => test.DisplayName)).toEqual(['FailsOnPurpose']);
        });

        it('debugs them by attaching the debugger to the test host VSTest starts', async () => {
            const attached: [string, number][] = [];
            const tests = vstestExplorer('NUnitTests-discover', {
                attachDebugger: async (project: any, processId: number) => { attached.push([project.projectPath, processId]); return true; },
            });
            await tests.refresh(false);
            (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('NUnitTests-debug')(port);
            const [, debug] = mock.controller.profiles;

            await debug.handler({ include: [mock.controller.items.get(nunit)], exclude: [] }, token);

            expect(attached).toEqual([[nunit, expect.any(Number)]]);
            expect(mock.runs[0].events).toEqual(expect.arrayContaining(['failed FailsOnPurpose', 'passed SumsTheLines']));
        });

        describe('run settings', () => {
            const team = '<RunSettings><RunConfiguration><MaxCpuCount>0</MaxCpuCount></RunConfiguration><DataCollectionRunSettings><DataCollectors /></DataCollectionRunSettings></RunSettings>';
            const evaluate = (settingsOf: (p: string) => string | undefined) => async (p: string) => ({
                projectPath: p,
                targetPath: p.replace(/[^/]+\.csproj$/, `bin/Debug/net10.0/${path.basename(p, '.csproj')}.dll`),
                testingPlatform: false,
                vstestConsolePath: '/sdk/vstest.console.dll',
                ...(settingsOf(p) ? { runSettingsPath: settingsOf(p) } : {}),
            });

            it('discovers with the project\'s run settings, and runs projects sharing them in one vstest.console session', async () => {
                const discoverySent: any[] = [];
                const tests = vstestExplorer('XUnit2Tests-discover', {
                    evaluate: evaluate(() => '/repo/team.runsettings'),
                    readRunSettings: () => team,
                    startVsTest: async (project: any, port: number) => replayVsTest(project.projectPath === nunit ? 'NUnitTests-discover' : 'XUnit2Tests-discover', discoverySent)(port),
                });
                await tests.refresh(false);
                const discovery = discoverySent.filter(m => m.MessageType === 'TestDiscovery.Start');
                expect(discovery).toHaveLength(2);
                expect(discovery[0].Payload.RunSettings).toBe('<RunSettings><RunConfiguration><DesignMode>true</DesignMode><MaxCpuCount>0</MaxCpuCount></RunConfiguration></RunSettings>');

                const sent: any[] = [];
                let sessions = 0;
                (tests as any).deps.startVsTest = async (_project: any, port: number) => { sessions++; return replayVsTest('XUnit2Tests-run', sent)(port); };
                const [run] = mock.controller.profiles;
                await run.handler({ include: undefined, exclude: [] }, token);

                expect(sessions).toBe(1);
                const request = sent.find(m => m.MessageType === 'TestExecution.RunAllWithDefaultHost');
                expect(request.Payload.Sources).toEqual([
                    '/repo/tests/Shop.Core.XUnit2Tests/bin/Debug/net10.0/Shop.Core.XUnit2Tests.dll',
                    '/repo/tests/Shop.Core.NUnitTests/bin/Debug/net10.0/Shop.Core.NUnitTests.dll',
                ]);
                expect(request.Payload.RunSettings).toContain('<MaxCpuCount>0</MaxCpuCount>');
                expect(request.Payload.RunSettings).not.toContain('DataCollectionRunSettings');
                expect(mock.runs[0].events).toEqual(expect.arrayContaining(['passed NoDiscountBelowTen', 'failed FailsOnPurpose']));
            });

            it('one project runs selected tests: the whole group goes as test cases', async () => {
                const tests = vstestExplorer('XUnit2Tests-discover', { evaluate: evaluate(() => '/repo/team.runsettings'), readRunSettings: () => team });
                await tests.refresh(false);
                const sent: any[] = [];
                (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('NUnitTests-run', sent)(port);
                const orderTests = mock.controller.items.get(nunit).children.get('namespace:Shop.Core.NUnitTests.Orders').children.get('class:Shop.Core.NUnitTests.Orders.OrderTests');
                const [run] = mock.controller.profiles;

                await run.handler({ include: [mock.controller.items.get(xunit2), orderTests.children.get('6c9c8c82-38ae-7f87-8c24-0a264044ae98')], exclude: [] }, token);

                const request = sent.find(m => m.MessageType === 'TestExecution.RunAllWithDefaultHost');
                expect(request.Payload.Sources).toBeUndefined();
                // all four xUnit cases, and the one NUnit test
                expect(request.Payload.TestCases.map((test: any) => test.Source.replace(/^.*\//, ''))).toEqual([
                    'Shop.Core.XUnit2Tests.dll', 'Shop.Core.XUnit2Tests.dll', 'Shop.Core.XUnit2Tests.dll', 'Shop.Core.XUnit2Tests.dll', 'Shop.Core.NUnitTests.dll',
                ]);
                expect(request.Payload.TestCases[4].DisplayName).toBe('FailsOnPurpose');
            });

            it('projects with different run settings get their own sessions; an unreadable file runs with the default settings', async () => {
                const tests = vstestExplorer('XUnit2Tests-discover', {
                    evaluate: evaluate(p => p === nunit ? '/repo/missing.runsettings' : undefined),
                    readRunSettings: () => undefined,
                });
                await tests.refresh(false);
                const sent: any[] = [];
                let sessions = 0;
                (tests as any).deps.startVsTest = async (project: any, port: number) => { sessions++; return replayVsTest(project.projectPath === nunit ? 'NUnitTests-run' : 'XUnit2Tests-run', sent)(port); };
                const [run] = mock.controller.profiles;
                await run.handler({ include: undefined, exclude: [] }, token);

                expect(sessions).toBe(2);
                expect(sent.filter(m => m.MessageType === 'TestExecution.RunAllWithDefaultHost').map(m => m.Payload.RunSettings))
                    .toEqual([DEFAULT_RUN_SETTINGS, DEFAULT_RUN_SETTINGS]);
            });
            it('projects run through Mono (.NET Framework outside Windows) get their own session, apart from the others', async () => {
                const fx = '/repo/tests/Fx/Fx.csproj';
                const tests = vstestExplorer('XUnit2Tests-discover', {
                    projects: () => [xunit2, nunit, fx],
                    evaluate: async (p: string) => ({
                        ...(await evaluate(() => '/repo/team.runsettings')(p)),
                        ...(p === fx ? { targetPath: '/repo/tests/Fx/bin/Debug/net472/Fx.dll', netFramework: true } : {}),
                    }),
                    platform: () => 'linux',
                    readRunSettings: () => team,
                    startVsTest: async (project: any, port: number) => replayVsTest(project.projectPath === nunit ? 'NUnitTests-discover' : 'XUnit2Tests-discover')(port),
                });
                await tests.refresh(false);
                const sent: any[] = [];
                const started: string[] = [];
                (tests as any).deps.startVsTest = async (project: any, port: number) => { started.push(project.projectPath); return replayVsTest('XUnit2Tests-run', sent)(port); };
                const [run] = mock.controller.profiles;
                await run.handler({ include: undefined, exclude: [] }, token);

                expect(started).toEqual([xunit2, fx]);
                expect(sent.filter(m => m.MessageType === 'TestExecution.RunAllWithDefaultHost').map(m => m.Payload.Sources)).toEqual([
                    ['/repo/tests/Shop.Core.XUnit2Tests/bin/Debug/net10.0/Shop.Core.XUnit2Tests.dll', '/repo/tests/Shop.Core.NUnitTests/bin/Debug/net10.0/Shop.Core.NUnitTests.dll'],
                    ['/repo/tests/Fx/bin/Debug/net472/Fx.dll'],
                ]);
            });

            it('debugging leaves out only the Mono group, the others are debugged', async () => {
                const fx = '/repo/tests/Fx/Fx.csproj';
                const tests = vstestExplorer('NUnitTests-discover', {
                    projects: () => [nunit, fx],
                    evaluate: async (p: string) => ({
                        ...(await evaluate(() => undefined)(p)),
                        ...(p === fx ? { netFramework: true } : {}),
                    }),
                    platform: () => 'linux',
                    startVsTest: async (_project: any, port: number) => replayVsTest('NUnitTests-discover')(port),
                    attachDebugger: async () => true,
                });
                await tests.refresh(false);
                const started: string[] = [];
                (tests as any).deps.startVsTest = async (project: any, port: number) => { started.push(project.projectPath); return replayVsTest('NUnitTests-debug')(port); };
                const [, debug] = mock.controller.profiles;
                await debug.handler({ include: undefined, exclude: [] }, token);

                expect(started).toEqual([nunit]);
                expect(mock.runs[0].output.join('')).toContain(monoDebugUnsupported());
            });
        });

        describe('on .NET Framework (net472)', () => {
            const netFramework = (overrides: Record<string, unknown> = {}) => vstestExplorer('NUnitTests-discover', {
                projects: () => [nunit],
                evaluate: async (p: string) => ({ projectPath: p, targetPath: '/repo/N/bin/Debug/net472/N.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll', netFramework: true }),
                platform: () => 'linux',
                ...overrides,
            });
            const cannotRun = '.NET Framework test projects need Mono outside Windows, and `mono` is not on the PATH';

            it('says why the tests cannot be discovered when they cannot run here', async () => {
                await netFramework({ startVsTest: async () => { throw new Error(cannotRun); } }).refresh(false);
                expect(mock.controller.items.get(nunit).error).toBe(`Discovering tests failed: ${cannotRun}`);
            });

            it('says why in the run output and on the project when the tests cannot run here', async () => {
                const tests = netFramework({ startVsTest: async () => { throw new Error(cannotRun); } });
                await tests.refresh(false);
                const [run] = mock.controller.profiles;

                await run.handler({ include: [mock.controller.items.get(nunit)], exclude: [] }, token);

                expect(mock.runs[0].output.join('')).toContain(cannotRun);
                expect(mock.runs[0].events).toContain('errored Shop.Core.NUnitTests');
                expect(mock.runs[0].messages.get('Shop.Core.NUnitTests').message).toBe(cannotRun);
            });

            it('says debugging them is not supported outside Windows', async () => {
                const tests = netFramework();
                await tests.refresh(false);
                const started: unknown[] = [];
                (tests as any).deps.startVsTest = async (project: unknown) => { started.push(project); throw new Error('not started'); };
                const [, debug] = mock.controller.profiles;

                await debug.handler({ include: [mock.controller.items.get(nunit)], exclude: [] }, token);

                expect(started).toEqual([]);
                expect(mock.runs[0].output.join('')).toContain(monoDebugUnsupported());
                expect(mock.runs[0].messages.get('SumsTheLines').message).toBe(monoDebugUnsupported());
            });

            it('debugs them on Windows like other VSTest projects (with the clr debugger of Microsoft\'s C# extension)', async () => {
                const attached: number[] = [];
                const tests = netFramework({ platform: () => 'win32', clrDebugger: () => true, attachDebugger: async (_project: unknown, processId: number) => { attached.push(processId); return true; } });
                await tests.refresh(false);
                (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('NUnitTests-debug')(port);
                const [, debug] = mock.controller.profiles;

                await debug.handler({ include: [mock.controller.items.get(nunit)], exclude: [] }, token);

                expect(attached).toHaveLength(1);
            });

            it('says on Windows that debugging them needs the clr debugger of Microsoft\'s C# extension (the Open VSX one\'s netcoredbg debugs .NET only)', async () => {
                const tests = netFramework({ platform: () => 'win32', clrDebugger: () => false });
                await tests.refresh(false);
                const started: unknown[] = [];
                (tests as any).deps.startVsTest = async (project: unknown) => { started.push(project); throw new Error('not started'); };
                const [, debug] = mock.controller.profiles;

                await debug.handler({ include: [mock.controller.items.get(nunit)], exclude: [] }, token);

                expect(started).toEqual([]);
                expect(mock.runs[0].output.join('')).toContain(clrDebuggerMissing());
            });
        });
    });

    describe('Microsoft.Testing.Platform apps on .NET Framework (xUnit v3 net472)', () => {
        const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };
        const netFrameworkApp = (platform: NodeJS.Platform, overrides: Record<string, unknown> = {}) => {
            const starts: boolean[] = [];
            const tests = explorer({
                evaluate: async (p: string) => ({ projectPath: p, targetPath: '/repo/X3/bin/Debug/net472/X3.exe', testingPlatform: true, netFramework: true }),
                platform: () => platform,
                start: async (_project: unknown, args: string[], debug: boolean) => { starts.push(debug); return replayApp(args); },
                ...overrides,
            });
            return { tests, starts };
        };

        it('are not started in the debugger outside Windows: debugging them is refused', async () => {
            const { tests, starts } = netFrameworkApp('linux');
            await tests.refresh(false);
            const [, debug] = mock.controller.profiles;

            await debug.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(starts).not.toContain(true);
            expect(mock.runs[0].output.join('')).toContain(monoDebugUnsupported());
            expect(mock.runs[0].events).toContain('errored Adds');
        });

        it('are started in the debugger on Windows', async () => {
            const { tests, starts } = netFrameworkApp('win32', { clrDebugger: () => true });
            await tests.refresh(false);
            const [, debug] = mock.controller.profiles;

            await debug.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(starts).toContain(true);
            expect(mock.runs[0].events).toContain('passed Adds');
        });

        it('are refused on Windows without Microsoft\'s C# extension (the clr debugger)', async () => {
            const { tests, starts } = netFrameworkApp('win32', { clrDebugger: () => false });
            await tests.refresh(false);
            const [, debug] = mock.controller.profiles;

            await debug.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(starts).not.toContain(true);
            expect(mock.runs[0].output.join('')).toContain(clrDebuggerMissing());
        });
    });

    describe('multi-targeted projects', () => {
        const perFramework = (frameworks: () => string[]) => ({
            frameworks: async () => frameworks(),
            evaluate: async (p: string, _configuration: string, framework?: string) =>
                ({ projectPath: p, targetPath: `/repo/X3/bin/Debug/${framework}/X3.dll`, testingPlatform: true, targetFramework: framework }),
        });
        const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };

        it('lists the project once per target framework', async () => {
            await explorer(perFramework(() => ['net8.0', 'net10.0'])).refresh(false);
            const labels: string[] = [];
            mock.controller.items.forEach((item: any) => labels.push(item.label));
            expect(labels).toEqual(['X3 (net8.0)', 'X3 (net10.0)']);
        });

        it('builds each framework on its own, one after the other', async () => {
            const built: unknown[] = [];
            await explorer({ ...perFramework(() => ['net8.0', 'net10.0']), build: async (_p: string, _c: string, _o: unknown, framework?: string) => { built.push(framework); return true; } }).refresh(true);
            expect(built).toEqual(['net8.0', 'net10.0']);
        });

        it('builds the test projects one at a time, since they share the projects they reference', async () => {
            let running = 0;
            let most = 0;
            const tests = explorer({
                projects: () => ['/repo/A/A.csproj', '/repo/B/B.csproj', '/repo/C/C.csproj'],
                readProject: () => '<Project><ItemGroup><PackageReference Include="xunit.v3" /></ItemGroup></Project>',
                build: async () => { most = Math.max(most, ++running); await new Promise(resolve => setTimeout(resolve, 20)); running--; return true; }, // deliberate: a build that takes a moment
            });
            await tests.refresh(true);
            expect(most).toBe(1);
        });

        it('runs the tests of the framework asked for', async () => {
            const started: string[] = [];
            await explorer({
                ...perFramework(() => ['net8.0', 'net10.0']),
                start: async (project: { targetFramework?: string }, args: string[]) => { started.push(project.targetFramework ?? ''); return replayApp(args); },
            }).refresh(false);
            started.length = 0;
            const [run] = mock.controller.profiles;
            await run.handler({ include: [mock.controller.items.get(`${projectPath}|net10.0`)], exclude: [] }, token);
            expect(new Set(started)).toEqual(new Set(['net10.0']));
        });

        it('drops the item of a framework taken out of the project', async () => {
            let frameworks = ['net8.0', 'net10.0'];
            const tests = explorer(perFramework(() => frameworks));
            await tests.refresh(false);
            frameworks = ['net10.0'];
            await tests.refresh(false);
            const labels: string[] = [];
            mock.controller.items.forEach((item: any) => labels.push(item.label));
            expect(labels).toEqual(['X3 (net10.0)']);
        });
    });
});

describe('TestExplorer follows changes to test project files without a build', () => {
    const lib = '/repo/Lib/Lib.csproj';
    const other = '/repo/Other/Other.csproj';
    const testPackage = '<Project><ItemGroup><PackageReference Include="xunit.v3" /></ItemGroup></Project>';
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };
    /** Waits for the debounce (10 ms here) and the refresh it starts */
    const settle = async (tests: TestExplorer) => {
        await new Promise(resolve => setTimeout(resolve, 60)); // deliberate: timers fire in order, so the 10 ms debounce has started its refresh before this one ends
        await (tests as any).refreshing;
    };
    const labels = () => {
        const all: string[] = [];
        mock.controller.items.forEach((item: any) => all.push(item.label));
        return all;
    };
    /** A solution of X3 (a test project), Lib and Other; what is evaluated and built is counted */
    const changing = (overrides: Record<string, unknown> = {}) => {
        const evaluated: string[] = [];
        const built: string[] = [];
        let frameworks: string[] = [];
        let projects = [projectPath, lib];
        let texts: Record<string, string> = { [projectPath]: testPackage };
        const builtFrameworks = new Set(['net10.0', '']);
        const tests = explorer({
            projectChangeDelayMs: 10,
            projects: () => projects,
            readProject: (p: string) => texts[p] ?? '<Project />',
            frameworks: async (p: string) => p === projectPath ? frameworks : [],
            evaluate: async (p: string, _configuration: string, framework?: string) => {
                evaluated.push(framework ? `${path.basename(p, '.csproj')}|${framework}` : path.basename(p, '.csproj'));
                return { projectPath: p, targetPath: `${path.dirname(p)}/bin/Debug/${framework ?? 'net10.0'}/${path.basename(p, '.csproj')}.dll`, testingPlatform: true, ...(framework ? { targetFramework: framework } : {}) };
            },
            build: async (p: string) => { built.push(p); return true; },
            modified: (file: string) => builtFrameworks.has(file.split('/').slice(-2)[0]) ? 1 : undefined,
            ...overrides,
        });
        return {
            tests, evaluated, built, builtFrameworks,
            setFrameworks: (value: string[]) => { frameworks = value; },
            setProjects: (value: string[]) => { projects = value; },
            setText: (project: string, text: string) => { texts = { ...texts, [project]: text }; },
        };
    };

    beforeEach(() => {
        mock.controller.items.replace([]);
        mock.controller.profiles.length = 0;
        mock.runs.length = 0;
    });

    it('drops the item of a framework taken out of TargetFrameworks, without a build', async () => {
        const solution = changing();
        solution.setFrameworks(['net8.0', 'net10.0']);
        await solution.tests.refresh(false);
        expect(labels()).toEqual(['X3 (net8.0)', 'X3 (net10.0)']);

        solution.setFrameworks(['net10.0']);
        solution.tests.projectFilesChanged([projectPath]);
        await settle(solution.tests);

        expect(labels()).toEqual(['X3 (net10.0)']);
        expect(solution.built).toEqual([]);
    });

    it('adds the item of a new framework as not built yet, and keeps the tests of the built one', async () => {
        const solution = changing();
        await solution.tests.refresh(false);
        expect(labels()).toEqual(['X3']);

        solution.setFrameworks(['net8.0', 'net10.0']);
        solution.tests.projectFilesChanged([projectPath]);
        await settle(solution.tests);

        expect(labels()).toEqual(['X3 (net8.0)', 'X3 (net10.0)']);
        expect(mock.controller.items.get(`${projectPath}|net8.0`).description).toBe(NOT_BUILT);
        expect(outline(mock.controller.items.get(`${projectPath}|net10.0`).children)).toContain('  MathTests :3');
        expect(solution.built).toEqual([]);
    });

    it('drops the item of the project as a whole before it evaluates the frameworks it got (never both at once)', async () => {
        const seen: string[][] = [];
        const solution = changing();
        await solution.tests.refresh(false);
        const evaluate = (solution.tests as any).deps.evaluate;
        (solution.tests as any).deps.evaluate = async (...args: unknown[]) => { seen.push(labels()); return evaluate(...args); };

        solution.setFrameworks(['net8.0', 'net10.0']);
        solution.tests.projectFilesChanged([projectPath]);
        await settle(solution.tests);

        expect(seen.every(list => !list.includes('X3'))).toBe(true);
        expect(labels()).toEqual(['X3 (net8.0)', 'X3 (net10.0)']);
    });

    it('looks again once per burst of changes (a branch switch), at the changed projects only', async () => {
        const solution = changing();
        solution.setProjects([projectPath, lib, other]);
        solution.setText(other, testPackage);
        await solution.tests.refresh(false);
        solution.evaluated.length = 0;

        for (let i = 0; i < 20; i++) {
            solution.tests.projectFilesChanged([projectPath]);
        }
        await settle(solution.tests);

        expect(solution.evaluated).toEqual(['X3']);
    });

    it('takes project files and Directory.Build.props/targets; a props file re-evaluates the projects below it', async () => {
        const solution = changing();
        solution.setProjects([projectPath, other]);
        solution.setText(other, testPackage);
        await solution.tests.refresh(false);
        solution.evaluated.length = 0;

        solution.tests.projectFilesChanged(['/repo/X3/MathTests.cs', '/repo/Directory.Packages.props', '/repo/X3/bin/Debug/net10.0/X3.deps.json']);
        await settle(solution.tests);
        expect(solution.evaluated).toEqual([]);

        solution.tests.projectFilesChanged(['/repo/Other/Directory.Build.props']);
        await settle(solution.tests);
        expect(solution.evaluated).toEqual(['Other']);

        solution.evaluated.length = 0;
        solution.tests.projectFilesChanged(['/repo/Directory.Build.targets']);
        await settle(solution.tests);
        expect(solution.evaluated.sort()).toEqual(['Other', 'X3']);
    });

    // 1.5 review nit 20: the folder of a props file at a drive root (C:\) already ends with the separator; C:\\ matched nothing
    it('a Directory.Build.props at the root of the drive re-evaluates every project', async () => {
        const solution = changing();
        solution.setProjects([projectPath, other]);
        solution.setText(other, testPackage);
        await solution.tests.refresh(false);
        solution.evaluated.length = 0;

        solution.tests.projectFilesChanged([path.join(path.parse(projectPath).root, 'Directory.Build.props')]);
        await settle(solution.tests);
        expect(solution.evaluated.sort()).toEqual(['Other', 'X3']);
    });

    it('lists a project that got a test package, and drops one that lost it', async () => {
        const solution = changing();
        await solution.tests.refresh(false);
        expect(labels()).toEqual(['X3']);

        solution.setText(lib, testPackage);
        solution.tests.projectFilesChanged([lib]);
        await settle(solution.tests);
        expect(labels()).toEqual(['X3', 'Lib']);

        solution.setText(projectPath, '<Project />');
        solution.tests.projectFilesChanged([projectPath]);
        await settle(solution.tests);
        expect(labels()).toEqual(['Lib']);
    });

    it('follows test projects added to and removed from the solution, without evaluating the others again', async () => {
        const solution = changing();
        await solution.tests.refresh(false);
        solution.evaluated.length = 0;

        solution.setProjects([projectPath, lib, other]);
        solution.setText(other, testPackage);
        solution.tests.solutionChanged();
        await settle(solution.tests);
        expect(labels()).toEqual(['X3', 'Other']);
        expect(solution.evaluated).toEqual(['Other']);

        solution.setProjects([lib, other]);
        solution.tests.solutionChanged();
        await settle(solution.tests);
        expect(labels()).toEqual(['Other']);
    });

    it('says a project whose new test package is not restored yet is not built yet, rather than discovering its old build', async () => {
        const started: unknown[] = [];
        const solution = changing({
            evaluate: async (p: string) => ({ projectPath: p, targetPath: '/repo/X3/bin/Debug/net10.0/X3.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll', notRestored: true }),
            startVsTest: async (project: unknown) => { started.push(project); throw new Error('not started'); },
        });
        await solution.tests.refresh(false);

        expect(mock.controller.items.get(projectPath).description).toBe(NOT_BUILT);
        expect(started).toEqual([]);
    });

    describe('a project file MSBuild cannot read (#77)', () => {
        const msbuildError = '/repo/X3/X3.csproj(3,3): error MSB4025: The project file could not be loaded. Line 3, position 3.\nsecond line';
        /** A test project whose file reads, then not (a saved typo), then again */
        const breaking = (frameworks: string[] = [], cause?: 'timeout' | 'noDotnet') => {
            let broken = false;
            const solution = changing({
                frameworks: async () => { if (broken) throw new ProjectReadError(msbuildError, cause); return frameworks; },
                evaluate: async (p: string, _configuration: string, framework?: string) => {
                    if (broken) throw new ProjectReadError(msbuildError, cause);
                    return { projectPath: p, targetPath: `/repo/X3/bin/Debug/${framework ?? 'net10.0'}/X3.dll`, testingPlatform: true, ...(framework ? { targetFramework: framework } : {}) };
                },
            });
            return { ...solution, setBroken: (value: boolean) => { broken = value; } };
        };

        it('keeps the item and its tests, with MSBuild\'s first error line as the reason', async () => {
            const solution = breaking();
            await solution.tests.refresh(false);
            const tests = outline(mock.controller.items.get(projectPath).children);
            expect(tests).toContain('  MathTests :3');

            solution.setBroken(true);
            solution.tests.projectFilesChanged([projectPath]);
            await settle(solution.tests);

            expect(labels()).toEqual(['X3']);
            const item = mock.controller.items.get(projectPath);
            const reason = 'The project file cannot be read: /repo/X3/X3.csproj(3,3): error MSB4025: The project file could not be loaded. Line 3, position 3.';
            expect(item.error).toBe(reason);
            expect(item.description).toBe(reason);
            expect(outline(item.children)).toEqual(tests);
            expect(solution.built).toEqual([]);
        });

        // 1.5 review nit 21: not "The project file cannot be read" when MSBuild timed out or dotnet is missing
        it.each([
            ['timeout', 'MSBuild did not answer within 60 seconds.'],
            ['noDotnet', 'dotnet was not found: is the .NET SDK installed and on the PATH?'],
        ] as const)('%s: says what happened', async (cause, reason) => {
            const solution = breaking([], cause);
            await solution.tests.refresh(false);
            solution.setBroken(true);
            solution.tests.projectFilesChanged([projectPath]);
            await settle(solution.tests);
            expect(mock.controller.items.get(projectPath).error).toBe(reason);
        });

        it('keeps every framework of a multi-targeted project', async () => {
            const solution = breaking(['net8.0', 'net10.0']);
            solution.builtFrameworks.add('net8.0');
            await solution.tests.refresh(false);

            solution.setBroken(true);
            solution.tests.projectFilesChanged([projectPath]);
            await settle(solution.tests);

            expect(labels()).toEqual(['X3 (net8.0)', 'X3 (net10.0)']);
            expect(mock.controller.items.get(`${projectPath}|net8.0`).error).toMatch(/^The project file cannot be read: .*MSB4025/);
        });

        it('recovers once the file reads again', async () => {
            const solution = breaking();
            await solution.tests.refresh(false);
            const tests = outline(mock.controller.items.get(projectPath).children);
            solution.setBroken(true);
            solution.tests.projectFilesChanged([projectPath]);
            await settle(solution.tests);

            solution.setBroken(false);
            solution.tests.projectFilesChanged([projectPath]);
            await settle(solution.tests);

            const item = mock.controller.items.get(projectPath);
            expect(item.error).toBeUndefined();
            expect(item.description).toBe('');
            expect(outline(item.children)).toEqual(tests);
        });

        it('says so on a refresh with a build too, without building', async () => {
            const solution = breaking();
            await solution.tests.refresh(false);
            solution.setBroken(true);
            await solution.tests.refresh(true);

            expect(mock.controller.items.get(projectPath).error).toMatch(/^The project file cannot be read: /);
            expect(solution.built).toEqual([]);
        });
    });

    describe('a missing .NET runtime', () => {
        const hostOutput = [
            'You must install or update .NET to run this application.', '',
            'App: /repo/X3/bin/Debug/net9.0/X3.dll', 'Architecture: x64',
            "Framework: 'Microsoft.NETCore.App', version '9.0.0' (x64)", '.NET location: /usr/share/dotnet/',
        ].join('\n');
        /** A test app the host refuses to start: it ends at once with the host's output */
        const refused = async () => ({ kill: () => { }, output: () => hostOutput, onExit: (listener: (code: number) => void) => { setTimeout(() => listener(150), 0); } });
        const net9 = { evaluate: async (p: string) => ({ projectPath: p, targetPath: '/repo/X3/bin/Debug/net9.0/X3.dll', testingPlatform: true }), start: refused };

        it('is named on the project item instead of the host\'s output', async () => {
            await explorer(net9).refresh(false);
            expect(mock.controller.items.get(projectPath).error).toBe('net9.0: the .NET 9.0 runtime is not installed');
            // An item without tests shows no error row in the Testing view: the description says it
            expect(mock.controller.items.get(projectPath).description).toBe('net9.0: the .NET 9.0 runtime is not installed');
        });

        it('is the message of a run, the host\'s output in the run output', async () => {
            const tests = explorer(net9);
            await tests.refresh(false);
            const [run] = mock.controller.profiles;

            await run.handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(mock.runs[0].messages.get('X3').message).toBe('net9.0: the .NET 9.0 runtime is not installed');
            expect(mock.runs[0].output.join('')).toContain('You must install or update .NET');
        });

        describe('VSTest projects (vstest.console says it in a log message about the test host)', () => {
            const log = `Testhost process for source(s) '/repo/N/bin/Debug/net9.0/N.dll' exited with error: ${hostOutput.replace('/repo/X3/bin/Debug/net9.0/X3.dll', '/repo/N/bin/Debug/net9.0/testhost.dll')}`;
            /** vstest.console whose test host could not start: a log message, then no tests and no results */
            const refusingVsTest = async (_project: unknown, port: number) => {
                const { encode, VsTestReader } = (await import('../../../../services/testing/vstestClient'));
                const socket = net.connect(port, '127.0.0.1');
                const reader = new VsTestReader();
                const say = (message: unknown) => socket.write(encode(message));
                socket.on('connect', () => say({ MessageType: 'TestSession.Connected', Payload: null }));
                socket.on('data', (chunk: Buffer) => {
                    for (const message of reader.push(chunk) as any[]) {
                        if (message.MessageType === 'ProtocolVersion') say({ MessageType: 'ProtocolVersion', Payload: 7 });
                        if (message.MessageType === 'TestDiscovery.Start') {
                            say({ MessageType: 'TestSession.Message', Payload: { MessageLevel: 2, Message: log } });
                            say({ MessageType: 'TestDiscovery.Completed', Payload: { TotalTests: 0, LastDiscoveredTests: null, IsAborted: false } });
                        }
                        if (message.MessageType === 'TestExecution.RunAllWithDefaultHost') {
                            say({ MessageType: 'TestSession.Message', Payload: { MessageLevel: 2, Message: log } });
                            say({ MessageType: 'TestExecution.Completed', Payload: { TestRunCompleteArgs: {}, LastRunTests: null } });
                        }
                        if (message.MessageType === 'TestSession.Terminate') socket.end();
                    }
                });
                return { kill: () => socket.destroy(), output: () => '' };
            };
            const nunit = '/repo/N/N.csproj';
            const vstest = () => explorer({
                projects: () => [nunit],
                readProject: () => '<Project><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" /></ItemGroup></Project>',
                evaluate: async (p: string) => ({ projectPath: p, targetPath: '/repo/N/bin/Debug/net9.0/N.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll' }),
                startVsTest: refusingVsTest,
            });

            it('is named on the project item', async () => {
                await vstest().refresh(false);
                expect(mock.controller.items.get(nunit).error).toBe('net9.0: the .NET 9.0 runtime is not installed');
                expect(mock.controller.items.get(nunit).description).toBe('net9.0: the .NET 9.0 runtime is not installed');
            });

            it('is the message of a run of the project', async () => {
                const tests = vstest();
                await tests.refresh(false);
                const [run] = mock.controller.profiles;

                await run.handler({ include: [mock.controller.items.get(nunit)], exclude: [] }, token);

                expect(mock.runs[0].messages.get('N').message).toBe('net9.0: the .NET 9.0 runtime is not installed');
            });
        });
    });
});

describe('Run with Coverage', () => {
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => { } }) };
    const xunit2 = '/repo/tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj';
    const assets = (packages: Record<string, string>) => JSON.stringify({
        targets: { 'net10.0': Object.fromEntries(Object.entries(packages).map(([id, version]) => [`${id}/${version}`, { type: 'package' }])) },
        project: { frameworks: { 'net10.0': { dependencies: Object.fromEntries(Object.keys(packages).map(id => [id, {}])) } } },
    });
    /** A report of the run (what the collector wrote), as coverlet writes it */
    const cobertura = (hits: number) => `<coverage><sources><source>/</source></sources><packages><package><classes>
        <class name="Shop.Core.Pricing" filename="repo/src/Shop.Core/Pricing.cs"><lines><line number="5" hits="${hits}" branch="False" /><line number="6" hits="0" branch="False" /></lines></class>
        </classes></package></packages></coverage>`;
    /** dotnet test's TRX of the xUnit v2 project: the ids VSTest discovered, one by name only (another id) */
    const trx = `<TestRun><Results>
        <UnitTestResult testId="24f5db00-c8ad-6ec7-9416-f27241e3be66" testName="Shop.Core.XUnit2Tests.Pricing.BulkDiscountTests.NoDiscountBelowTen" duration="00:00:00.0100000" outcome="Passed" />
        <UnitTestResult testId="00000000-0000-0000-0000-000000000001" testName="Shop.Core.XUnit2Tests.Pricing.BulkDiscountTests.FailsOnPurpose" outcome="Failed"><Output><ErrorInfo><Message>Assert.Equal() Failure</Message></ErrorInfo></Output></UnitTestResult>
        </Results><TestDefinitions>
        <UnitTest id="00000000-0000-0000-0000-000000000001"><TestMethod className="Shop.Core.XUnit2Tests.Pricing.BulkDiscountTests" name="FailsOnPurpose" /></UnitTest>
        </TestDefinitions></TestRun>`;

    function coverageDeps(overrides: Record<string, unknown> = {}) {
        const calls: string[] = [];
        const sink = { added: [] as any[], cleared: [] as string[], add: (_run: unknown, report: any) => sink.added.push(report), clear: (reason: string) => sink.cleared.push(reason), dispose: () => { } };
        const files: Record<string, string> = {};
        const deps = {
            view: () => sink,
            readAssets: () => assets({ 'coverlet.collector': '6.0.4' }),
            solutionRunSettings: () => '/repo/.runsettings',
            directory: () => { calls.push('directory'); return '/tmp/coverage/1'; },
            dotnetTest: async (args: string[]) => {
                calls.push(`dotnet ${args.join(' ')}`);
                files[native('/tmp/coverage/1/results.trx')] = trx;
                files[native('/tmp/coverage/1/a/coverage.cobertura.xml')] = cobertura(1);
                return 1;
            },
            findReports: () => Object.keys(files).filter(file => file.endsWith('.xml')),
            readFile: (file: string) => files[native(file)],
            removeDirectory: (dir: string) => calls.push(`remove ${dir}`),
            offerCodeCoverage: async (names: string[]) => { calls.push(`offer ${names.join(', ')}`); return 'without' as const; },
            addCodeCoverage: async (project: string, version: string | undefined) => { calls.push(`add ${path.basename(project)} ${version}`); return undefined; },
            ...overrides,
        };
        return { deps, calls, sink, files };
    }

    const vstestExplorer = (coverage: ReturnType<typeof coverageDeps>) => explorer({
        projects: () => [xunit2],
        readProject: () => '<Project><ItemGroup><PackageReference Include="Microsoft.NET.Test.Sdk" /></ItemGroup></Project>',
        evaluate: async (p: string) => ({ projectPath: p, targetPath: '/repo/tests/Shop.Core.XUnit2Tests/bin/Debug/net10.0/Shop.Core.XUnit2Tests.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll' }),
        startVsTest: async (_project: any, port: number) => replayVsTest('XUnit2Tests-discover')(port),
        coverage: coverage.deps,
    });
    const profile = (kind: number) => mock.controller.profiles.find((candidate: any) => candidate.kind === kind);

    beforeEach(() => {
        mock.controller.items.replace([]);
        mock.controller.profiles.length = 0;
        mock.runs.length = 0;
        mock.messages.length = 0;
    });

    it('adds a third profile, Run with Coverage, only with coverage', async () => {
        explorer();
        expect(mock.controller.profiles.map((candidate: any) => candidate.label)).toEqual(['Run', 'Debug']);
        mock.controller.profiles.length = 0;
        vstestExplorer(coverageDeps());
        expect(mock.controller.profiles.map((candidate: any) => [candidate.label, candidate.kind])).toEqual([['Run', 1], ['Debug', 2], ['Run with Coverage', 3]]);
    });

    it('VSTest with coverlet.collector: dotnet test with XPlat Code Coverage and the run settings, results from the TRX, the report to the coverage view', async () => {
        const coverage = coverageDeps();
        await vstestExplorer(coverage).refresh(false);

        await profile(3).handler({ include: [mock.controller.items.get(xunit2)], exclude: [] }, token);

        expect(coverage.calls).toEqual([
            'directory',
            `dotnet test ${xunit2} --no-build --configuration Debug --collect XPlat Code Coverage --settings /repo/.runsettings --results-directory /tmp/coverage/1 --logger trx;LogFileName=results.trx --nologo`,
            'remove /tmp/coverage/1',
        ]);
        const [testRun] = mock.runs;
        expect(testRun.events).toEqual(expect.arrayContaining(['passed NoDiscountBelowTen', 'failed FailsOnPurpose']));
        expect(testRun.messages.get('FailsOnPurpose').message).toBe('Assert.Equal() Failure');
        expect(coverage.sink.added).toHaveLength(1);
        expect(Object.fromEntries(coverage.sink.added[0].get(native('/repo/src/Shop.Core/Pricing.cs')))).toEqual({ 5: { hits: 1 }, 6: { hits: 0 } });
        expect(testRun.events.at(-1)).toBe('end');
        // A coverage run does not clear what it is about to show
        expect(coverage.sink.cleared).toEqual([]);
    });

    it('a selection runs with a filter of the tests\' names; the project\'s RunSettingsFilePath comes before the solution\'s file', async () => {
        const coverage = coverageDeps();
        const tests = vstestExplorer(coverage);
        (tests as any).deps.evaluate = async (p: string) => ({ projectPath: p, targetPath: '/repo/tests/Shop.Core.XUnit2Tests/bin/Debug/net10.0/Shop.Core.XUnit2Tests.dll', testingPlatform: false, vstestConsolePath: '/sdk/vstest.console.dll', runSettingsPath: '/repo/tests/tests.runsettings' });
        await tests.refresh(false);
        const failing = mock.controller.items.get(xunit2).children.get('namespace:Shop.Core.XUnit2Tests.Pricing').children.get('class:Shop.Core.XUnit2Tests.Pricing.BulkDiscountTests').children.get('b880f483-e65e-b213-2509-2f7b0589b78f');

        await profile(3).handler({ include: [failing], exclude: [] }, token);

        expect(coverage.calls[1]).toContain('--settings /repo/tests/tests.runsettings');
        expect(coverage.calls[1]).toContain('--filter FullyQualifiedName=Shop.Core.XUnit2Tests.Pricing.BulkDiscountTests.FailsOnPurpose --nologo');
    });

    it('VSTest without coverlet: Microsoft\'s collector in Cobertura format', async () => {
        const coverage = coverageDeps({ readAssets: () => assets({ 'Microsoft.CodeCoverage': '18.0.1' }) });
        await vstestExplorer(coverage).refresh(false);

        await profile(3).handler({ include: [mock.controller.items.get(xunit2)], exclude: [] }, token);

        expect(coverage.calls[1]).toContain('--collect Code Coverage;Format=Cobertura');
    });

    it('a normal run clears the coverage shown, before it runs', async () => {
        const coverage = coverageDeps();
        const tests = vstestExplorer(coverage);
        await tests.refresh(false);
        (tests as any).deps.startVsTest = async (_project: any, port: number) => replayVsTest('XUnit2Tests-run')(port);

        await profile(1).handler({ include: [mock.controller.items.get(xunit2)], exclude: [] }, token);

        expect(coverage.sink.cleared).toEqual(['a test run started']);
        expect(coverage.calls).toEqual([]);
    });

    describe('Microsoft.Testing.Platform', () => {
        const mtpExplorer = (coverage: ReturnType<typeof coverageDeps>, started: string[][]) => explorer({
            coverage: coverage.deps,
            start: async (_project: unknown, args: string[]) => { started.push(args); return replayApp(args); },
        });

        it('with Microsoft.Testing.Extensions.CodeCoverage: the server-mode run gets --coverage in Cobertura format into the results folder', async () => {
            const coverage = coverageDeps({ readAssets: () => assets({ 'Microsoft.Testing.Extensions.CodeCoverage': '18.12.0', 'Microsoft.Testing.Platform': '2.5.0' }) });
            coverage.files[native('/tmp/coverage/1/x.cobertura.xml')] = cobertura(3);
            const started: string[][] = [];
            await mtpExplorer(coverage, started).refresh(false);

            await profile(3).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(started[started.length - 1].slice(-5)).toEqual(['--coverage', '--coverage-output-format', 'cobertura', '--results-directory', '/tmp/coverage/1']);
            expect(mock.runs[0].events).toEqual(expect.arrayContaining(['passed Adds', 'failed Fails']));
            expect(Object.fromEntries(coverage.sink.added[0].get(native('/repo/src/Shop.Core/Pricing.cs')))).toEqual({ 5: { hits: 3 }, 6: { hits: 0 } });
        });

        it('without a collector: one question; Run without coverage runs it as Run does', async () => {
            const coverage = coverageDeps({ readAssets: () => assets({ 'Microsoft.Testing.Platform': '1.9.1' }) });
            const started: string[][] = [];
            await mtpExplorer(coverage, started).refresh(false);

            await profile(3).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(coverage.calls).toEqual(['offer X3']);
            expect(started[started.length - 1]).not.toContain('--coverage');
            expect(mock.runs[0].events).toEqual(expect.arrayContaining(['passed Adds']));
            expect(coverage.sink.added).toEqual([]);
        });

        it('without a collector: Add adds Microsoft.Testing.Extensions.CodeCoverage for the project\'s platform version, then runs with coverage', async () => {
            let added = false;
            const coverage = coverageDeps({
                readAssets: () => assets(added ? { 'Microsoft.Testing.Platform': '1.9.1', 'Microsoft.Testing.Extensions.CodeCoverage': '18.0.6' } : { 'Microsoft.Testing.Platform': '1.9.1' }),
                offerCodeCoverage: async () => 'add' as const,
            });
            coverage.deps.addCodeCoverage = async (project: string, version: string | undefined) => { coverage.calls.push(`add ${path.basename(project)} ${version}`); added = true; return undefined; };
            const started: string[][] = [];
            await mtpExplorer(coverage, started).refresh(false);

            await profile(3).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(coverage.calls).toEqual(['add X3.csproj 1.9.1', 'directory', 'remove /tmp/coverage/1']);
            expect(started[started.length - 1]).toContain('--coverage');
        });

        it('without a collector, found after the run\'s build: when the build after adding the package fails, the tests are errored with its errors, not run on the old build (#37)', async () => {
            let reads = 0;
            let added = false;
            // Before the run's build the project looked like one with a collector (not restored yet); after it, it has none
            const coverage = coverageDeps({
                readAssets: () => ++reads === 1 ? assets({ 'coverlet.collector': '6.0.4', 'Microsoft.NET.Test.Sdk': '17.0.0' })
                    : assets(added ? { 'Microsoft.Testing.Platform': '1.9.1', 'Microsoft.Testing.Extensions.CodeCoverage': '18.0.6' } : { 'Microsoft.Testing.Platform': '1.9.1' }),
                offerCodeCoverage: async () => 'add' as const,
            });
            coverage.deps.addCodeCoverage = async (project: string, version: string | undefined) => { coverage.calls.push(`add ${path.basename(project)} ${version}`); added = true; return undefined; };
            let builds = 0;
            const started: string[][] = [];
            const tests = explorer({
                coverage: coverage.deps,
                start: async (_project: unknown, args: string[]) => { started.push(args); return replayApp(args); },
                build: async (_p: string, _c: string, output: (text: string) => void) => {
                    if (++builds === 1) { return true; }
                    output('/w/X3.csproj : error NU1101: Unable to find package Microsoft.Testing.Extensions.CodeCoverage\n');
                    return false;
                },
            });
            await tests.refresh(false);
            reads = 0;
            const runs = started.length;

            await profile(3).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(coverage.calls).toContain('add X3.csproj 1.9.1');
            expect(builds).toBe(2);
            expect(started.length).toBe(runs);
            expect(mock.runs[0].events).toEqual(expect.arrayContaining(['errored Adds', 'errored Fails']));
            expect(mock.runs[0].messages.get('Adds').message).toBe('Build failed:\n/w/X3.csproj : error NU1101: Unable to find package Microsoft.Testing.Extensions.CodeCoverage');
            expect(coverage.sink.added).toEqual([]);
        });

        it('without a collector: Cancel skips the project\'s tests', async () => {
            const coverage = coverageDeps({ readAssets: () => assets({ 'Microsoft.Testing.Platform': '1.9.1' }), offerCodeCoverage: async () => undefined });
            const started: string[][] = [];
            await mtpExplorer(coverage, started).refresh(false);
            const discoveries = started.length;

            await profile(3).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(started.length).toBe(discoveries);
            expect(mock.runs[0].events).toEqual(expect.arrayContaining(['skipped Adds', 'skipped Fails']));
        });

        it('without a collector: the tests Cancel skips keep the durations of their last run (0 ms would make the next estimate too low)', async () => {
            let value: any;
            const saved: any[] = [];
            const durations = { get: () => value, update: (next: unknown) => { value = next; saved.push(next); } };
            const coverage = coverageDeps({ readAssets: () => assets({ 'Microsoft.Testing.Platform': '1.9.1' }), offerCodeCoverage: async () => undefined });
            await explorer({ coverage: coverage.deps, durations, start: async (_project: unknown, args: string[]) => replayApp(args) }).refresh(false);
            await profile(1).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);
            const measured = JSON.parse(JSON.stringify(value.tests));
            expect(Object.keys(measured).length).toBeGreaterThan(0);

            await profile(3).handler({ include: [mock.controller.items.get(projectPath)], exclude: [] }, token);

            expect(mock.runs[1].events).toEqual(expect.arrayContaining(['skipped Adds']));
            expect(value.tests).toEqual(measured);
        });
    });
});

describe('testBuildArgs (the build before a test run)', () => {
    it('gets the build options, as every build the extension starts (Visual Studio: Tools > Options > Build and Run)', async () => {
        const { testBuildArgs } = (await import('../../../../services/testing/testExplorer'));
        expect(testBuildArgs('/repo/X3/X3.csproj', 'Debug', 'net10.0', false, ['-maxCpuCount:2', '-nodeReuse:false'])).toEqual(
            ['build', '/repo/X3/X3.csproj', '--configuration', 'Debug', '--framework', 'net10.0', '-nologo', '-consoleLoggerParameters:NoSummary', '-maxCpuCount:2', '-nodeReuse:false']);
    });

    it('keeps no MSBuild worker process of other builds: Cancel has to reach every process of the build (#43)', async () => {
        // A reused node was started by an earlier build: it is not below this dotnet build (taskkill /T) nor in its process group,
        // so an Exec task that ran in it outlived Cancel (the 1.4 release gate, check-broken-build.mjs, on Linux and Windows)
        const { testBuildArgs } = (await import('../../../../services/testing/testExplorer'));
        const args: string[] = testBuildArgs('/r/X.csproj', 'Debug', undefined, false, []);
        expect(args).toContain('-nodeReuse:false');
        expect(testBuildArgs('/r/X.csproj', 'Debug', undefined, false, ['-nodeReuse:false']).filter((a: string) => a === '-nodeReuse:false')).toHaveLength(1);
    });

    it('runs in a process tree that Cancel ends as a whole, not through execFile\'s signal, which ends dotnet only (#43)', async () => {
        const processTree = (await import('../../../../core/processTree'));
        const inTree = vi.spyOn(processTree, 'execFileInTree').mockImplementation((...args: unknown[]) => {
            (args[4] as (error: Error | null, stdout: string, stderr: string) => void)(null, 'Build succeeded.', '');
            return undefined as never;
        });
        const workspace = mock.workspace;
        const getConfiguration = workspace.getConfiguration;
        workspace.getConfiguration = () => ({ get: (_key: string, fallback: unknown) => fallback });
        try {
            const cancel = new AbortController();
            const output: string[] = [];
            const built = await (new TestExplorer({ projects: () => [] }) as any).deps.build('/repo/X3/X3.csproj', 'Debug', (text: string) => output.push(text), 'net10.0', cancel.signal);
            expect(built).toBe(true);
            expect(output).toEqual(['Build succeeded.']);
            expect(inTree).toHaveBeenCalledWith('dotnet', expect.arrayContaining(['build', '/repo/X3/X3.csproj', '-nodeReuse:false']),
                expect.anything(), cancel.signal, expect.any(Function));
        } finally {
            inTree.mockRestore();
            workspace.getConfiguration = getConfiguration;
        }
    });

    it('builds for the project\'s platform from the Configuration Manager, none for Any CPU (#148)', async () => {
        const { testBuildArgs } = (await import('../../../../services/testing/testExplorer'));
        expect(testBuildArgs('/r/X.csproj', 'Release', undefined, false, [], 'minimal', 'x64').slice(0, 5)).toEqual(['build', '/r/X.csproj', '--configuration', 'Release', '-property:Platform=x64']);
        expect(testBuildArgs('/r/X.csproj', 'Debug', undefined, false, [], 'minimal', 'Any CPU').join(' ')).not.toContain('Platform');
    });

    it('gets the verbosity of shinobi.tests.verbosity, none for minimal', async () => {
        const { testBuildArgs } = (await import('../../../../services/testing/testExplorer'));
        expect(testBuildArgs('/r/X.csproj', 'Debug', undefined, false, [], 'detailed')).toEqual(
            ['build', '/r/X.csproj', '--configuration', 'Debug', '-nologo', '-consoleLoggerParameters:NoSummary', '-verbosity:detailed', '-nodeReuse:false']);
        expect(testBuildArgs('/r/X.csproj', 'Debug', undefined, false, [], 'minimal')).not.toContain('-verbosity:minimal');
    });
});
