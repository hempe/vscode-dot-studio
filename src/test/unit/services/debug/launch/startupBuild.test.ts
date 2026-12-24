import { describe, expect, it, vi } from "vitest";
import * as path from 'path';
import { configurationProfileName, NO_STARTUP, parseStartupBuild, parseStartupState, sameStartup, STARTUP_DEBUG_TYPES } from '../../../../../services/debug/launch/startupBuild';

const workspacePath = path.resolve('/ws');
const app = path.resolve(workspacePath, 'App/App.csproj');

const launch = (startup: Record<string, unknown> | undefined, extra: object[] = []) =>
    JSON.stringify({ version: '0.2.0', configurations: [...extra, ...(startup ? [{ name: 'Startup', ...startup }] : [])] });
const tasks = (args: unknown, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ version: '2.0.0', tasks: [{ label: 'build', args: ['build', 'Other/Other.csproj'] }, { label: 'StartupPreBuild', type: 'process', args, ...extra }] });

const coreclr = launch({ type: 'coreclr', request: 'launch', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll' });
const prebuild = tasks(['build', 'App/App.csproj', '--framework', 'net10.0', '--configuration', 'Debug', '/property:GenerateFullPaths=true']);

describe('parseStartupBuild', () => {
    it('reads the project and framework of the StartupPreBuild task', () => {
        expect(parseStartupBuild(coreclr, prebuild, workspacePath)).toEqual({ projectPath: app, framework: 'net10.0' });
    });

    it('reads startup configurations written before the configuration was part of the task', () => {
        expect(parseStartupBuild(coreclr, tasks(['build', 'App/App.csproj', '--framework', 'net10.0', '/property:GenerateFullPaths=true']), workspacePath))
            .toEqual({ projectPath: app, framework: 'net10.0' });
    });

    it('keeps an absolute project path', () => {
        const absolute = path.resolve('/elsewhere/App/App.csproj');
        expect(parseStartupBuild(coreclr, tasks(['build', absolute]), workspacePath)?.projectPath).toBe(absolute);
    });

    it('has no framework without --framework, or when --framework has no value', () => {
        expect(parseStartupBuild(coreclr, tasks(['build', 'App/App.csproj']), workspacePath)).toEqual({ projectPath: app, framework: undefined });
        expect(parseStartupBuild(coreclr, tasks(['build', 'App/App.csproj', '--framework']), workspacePath)).toEqual({ projectPath: app, framework: undefined });
        expect(parseStartupBuild(coreclr, tasks(['build', 'App/App.csproj', '--framework', 8]), workspacePath)).toEqual({ projectPath: app, framework: undefined });
    });

    it.each(['coreclr', 'clr', 'mono', 'blazorwasm', 'dotnet-run', 'aspire'])('a Startup configuration of type %s names the startup project', type => {
        expect(parseStartupBuild(launch({ type, request: 'launch' }), prebuild, workspacePath)?.projectPath).toBe(app);
    });

    it('the debug types are those the extension writes (Blazor WebAssembly and Run without debugger included)', () => {
        vi.isolateModules(async () => {
            vi.doMock('vscode', () => ({}), { virtual: true });
            const { BLAZOR_DEBUG_TYPE } = await vi.importActual('../../../../../services/debug/blazor/blazorLaunch');
            const { RUN_DEBUG_TYPE } = await vi.importActual('../../../../../services/debug/run/runWithoutDebugger');
            expect(STARTUP_DEBUG_TYPES).toEqual(expect.arrayContaining([BLAZOR_DEBUG_TYPE, RUN_DEBUG_TYPE]));
        });
    });

    it('no startup project without launch.json, without a Startup configuration, or with a Startup of another debug type', () => {
        expect(parseStartupBuild(undefined, prebuild, workspacePath)).toBeUndefined();
        expect(parseStartupBuild(launch(undefined, [{ name: 'Attach', type: 'coreclr', request: 'attach' }]), prebuild, workspacePath)).toBeUndefined();
        expect(parseStartupBuild(launch({ type: 'node', request: 'launch' }), prebuild, workspacePath)).toBeUndefined();
        expect(parseStartupBuild(launch({ request: 'launch' }), prebuild, workspacePath)).toBeUndefined();
    });

    it('no startup project for a multi-project startup profile (a "Startup" compound, no configuration)', () => {
        const compound = JSON.stringify({ configurations: [{ name: 'Api', type: 'coreclr', request: 'launch' }], compounds: [{ name: 'Startup', configurations: ['Api'] }] });
        expect(parseStartupBuild(compound, prebuild, workspacePath)).toBeUndefined();
    });

    it('no startup project without tasks.json, without the StartupPreBuild task, or when it is not a build of a project', () => {
        expect(parseStartupBuild(coreclr, undefined, workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, JSON.stringify({ tasks: [{ label: 'build', args: ['build', 'App/App.csproj'] }] }), workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, JSON.stringify({ version: '2.0.0' }), workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, tasks(undefined), workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, tasks('build App/App.csproj'), workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, tasks(['run', 'App/App.csproj']), workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, tasks(['build']), workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, tasks(['build', 42]), workspacePath)).toBeUndefined();
    });

    it('reads JSON with comments, trailing commas and a byte order mark', () => {
        const launchText = '\uFEFF{\n  // mine\n  "configurations": [\n    { "name": "Startup", "type": "coreclr", /* x */ },\n  ],\n}';
        const tasksText = '{\n  "tasks": [\n    // the startup build\n    { "label": "StartupPreBuild", "args": ["build", "App/App.csproj", "--framework", "net8.0",], },\n  ],\n}';
        expect(parseStartupBuild(launchText, tasksText, workspacePath)).toEqual({ projectPath: app, framework: 'net8.0' });
    });

    it('reads what it can of files with syntax errors, as the parser recovers, and does not throw on garbage', () => {
        expect(parseStartupBuild('not json', prebuild, workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, 'not json', workspacePath)).toBeUndefined();
        expect(parseStartupBuild('', '', workspacePath)).toBeUndefined();
        expect(parseStartupBuild('[]', '[]', workspacePath)).toBeUndefined();
        expect(parseStartupBuild(JSON.stringify({ configurations: [null, 3] }), prebuild, workspacePath)).toBeUndefined();
        expect(parseStartupBuild(coreclr, JSON.stringify({ tasks: [null, 'x'] }), workspacePath)).toBeUndefined();
    });

    it('takes the first Startup configuration and the first StartupPreBuild task', () => {
        const twoStartups = launch({ type: 'coreclr' }, [{ name: 'Startup', type: 'node' }]);
        expect(parseStartupBuild(twoStartups, prebuild, workspacePath)).toBeUndefined();
        const twoTasks = JSON.stringify({ tasks: [{ label: 'StartupPreBuild', args: ['build', 'A/A.csproj'] }, { label: 'StartupPreBuild', args: ['build', 'B/B.csproj'] }] });
        expect(parseStartupBuild(coreclr, twoTasks, workspacePath)?.projectPath).toBe(path.resolve(workspacePath, 'A/A.csproj'));
    });
});

describe('parseStartupState', () => {
    it('the startup project and framework of parseStartupBuild, with the launch profile of the Startup configuration', () => {
        const withProfile = launch({ type: 'coreclr', request: 'launch', launchSettingsProfile: 'https' });
        expect(parseStartupState(withProfile, prebuild, workspacePath)).toEqual({ projectPath: app, framework: 'net10.0', launchProfile: 'https', profileCompound: false });
    });

    it("an aspire configuration's profile is its launchProfile", () => {
        expect(parseStartupState(launch({ type: 'aspire', launchProfile: 'http', launchSettingsProfile: 'no' }), prebuild, workspacePath).launchProfile).toBe('http');
        expect(configurationProfileName({ type: 'coreclr', launchProfile: 'http' })).toBeUndefined();
        expect(configurationProfileName(undefined)).toBeUndefined();
    });

    it('without launch.json: no startup state, tasks.json is not looked at', () => {
        expect(parseStartupState(undefined, prebuild, workspacePath)).toEqual(NO_STARTUP);
    });

    it('a launch profile is read from a Startup of another debug type too (as the status bar did), the project is not', () => {
        expect(parseStartupState(launch({ type: 'node', launchSettingsProfile: 'https' }), prebuild, workspacePath))
            .toEqual({ ...NO_STARTUP, launchProfile: 'https' });
    });

    it('the Startup compound of a startup profile, not when launch.json has syntax errors', () => {
        const compound = JSON.stringify({ configurations: [{ name: 'P: App', type: 'coreclr' }], compounds: [{ name: 'Startup', configurations: ['P: App'] }] });
        expect(parseStartupState(compound, prebuild, workspacePath)).toEqual({ ...NO_STARTUP, profileCompound: true });
        expect(parseStartupState(compound.slice(0, -1), prebuild, workspacePath).profileCompound).toBe(false);
    });

    it('sameStartup compares every part', () => {
        const base = parseStartupState(coreclr, prebuild, workspacePath);
        expect(sameStartup(base, { ...base })).toBe(true);
        expect(sameStartup(base, { ...base, framework: 'net9.0' })).toBe(false);
        expect(sameStartup(base, { ...base, launchProfile: 'x' })).toBe(false);
        expect(sameStartup(base, { ...base, profileCompound: true })).toBe(false);
        expect(sameStartup(base, { ...base, projectPath: null })).toBe(false);
    });
});
