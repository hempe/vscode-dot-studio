const env = {
    solution: undefined as undefined | { solutionPath: string; projects: Map<string, unknown>; configurationModel?: any },
    configuration: 'Debug',
    platform: 'Any CPU',
    settings: {} as Record<string, unknown>,
};

vi.mock('vscode', () => {
    class Task {
        group: unknown;
        constructor(
            public definition: any,
            public scope: any,
            public name: string,
            public source: string,
            public execution: any,
            public problemMatchers: string[]
        ) { }
    }
    class ProcessExecution {
        constructor(public command: string, public args: string[], public options: any) { }
    }
    return {
        Task,
        ProcessExecution,
        TaskGroup: { Build: { id: 'build' } },
        TaskScope: { Workspace: 2 },
        workspace: { workspaceFolders: [{ name: 'repo', uri: { fsPath: '/repo' } }], getConfiguration: (section: string) => ({ get: (key: string, fallback: unknown) => env.settings[`${section}.${key}`] ?? fallback }) },
    };
});

vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => env.solution },
}));

vi.mock('../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: { get active() { return env.configuration; }, get activePlatform() { return env.platform; } },
}));

import { afterEach, describe, expect, test, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createDotnetTask, dotnetTaskArgs, DotnetTaskDefinition, DotnetTaskProvider, DOTNET_TASK_TYPE } from '../../../../services/build/dotnetTaskProvider';

describe('dotnetTaskArgs', () => {
    test('build, rebuild, clean and restore', () => {
        expect(dotnetTaskArgs('build', '/repo/All.sln', 'Debug')).toEqual(
            ['build', '/repo/All.sln', '--configuration', 'Debug', '-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign', '-property:GenerateFullPaths=true', '-property:EmitCompilerGeneratedFiles=true']);
        expect(dotnetTaskArgs('rebuild', '/repo/All.sln', 'Release')).toEqual(
            ['build', '/repo/All.sln', '--configuration', 'Release', '--no-incremental', '-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign', '-property:GenerateFullPaths=true', '-property:EmitCompilerGeneratedFiles=true']);
        expect(dotnetTaskArgs('clean', '/repo/All.sln', 'Debug')).toEqual(
            ['clean', '/repo/All.sln', '--configuration', 'Debug', '-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign']);
        expect(dotnetTaskArgs('restore', '/repo/All.sln', 'Debug')).toEqual(['restore', '/repo/All.sln']);
        // shinobi.build.emitGeneratedFiles off: no source generator output
        expect(dotnetTaskArgs('build', '/repo/All.sln', 'Debug', undefined, false)).not.toContain('-property:EmitCompilerGeneratedFiles=true');
        expect(dotnetTaskArgs('pack', '/repo/Lib/Lib.csproj', 'Release')).toEqual(
            ['pack', '/repo/Lib/Lib.csproj', '--configuration', 'Release', '-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign', '-property:GenerateFullPaths=true']);
        // The profile decides configuration, framework and runtime
        expect(dotnetTaskArgs('publish', '/repo/Web/Web.csproj', 'Debug', 'FolderProfile').slice(0, 5)).toEqual(
            ['publish', '/repo/Web/Web.csproj', '-property:PublishProfile=FolderProfile', '--configuration', 'Debug']);
        expect(dotnetTaskArgs('publish', '/repo/Web/Web.csproj', '', 'FolderProfile')).toEqual(
            ['publish', '/repo/Web/Web.csproj', '-property:PublishProfile=FolderProfile', '-nologo', '-consoleLoggerParameters:NoSummary;ForceNoAlign', '-property:GenerateFullPaths=true']);
        // A profile of an older Visual Studio names the folder only as PublishUrl: it is passed on, with a trailing separator
        expect(dotnetTaskArgs('publish', '/repo/Web/Web.csproj', 'Debug', 'VSProfile', true, undefined, '/repo/Web/bin/out')).toContain(`-property:PublishDir=/repo/Web/bin/out${require('path').sep}`);
        // A container profile runs the SDK's PublishContainer: a console app's publish ignores WebPublishMethod=Container (no image, exit 0)
        expect(dotnetTaskArgs('publish', '/repo/Cli/Cli.csproj', 'Release', 'ContainerProfile', true, undefined, undefined, [], true).slice(0, 4)).toEqual(
            ['publish', '/repo/Cli/Cli.csproj', '-property:PublishProfile=ContainerProfile', '-target:PublishContainer']);
        expect(dotnetTaskArgs('publish', '/repo/Web/Web.csproj', 'Debug', 'FolderProfile')).not.toContain('-target:PublishContainer');
        // An Azure App Service profile builds into a folder: its Web Deploy (msdeploy.exe) or Zip Deploy (a password) step is turned off
        const azure = dotnetTaskArgs('publish', '/repo/Web/Web.csproj', 'Release', 'shop - Zip Deploy', true, undefined, '/tmp/pub', [], false, true);
        const sep = require('path').sep;
        expect(azure.slice(0, 5)).toEqual(['publish', '/repo/Web/Web.csproj', '-property:PublishProfile=shop - Zip Deploy', '-property:WebPublishMethod=FileSystem', `-property:PublishUrl=/tmp/pub${sep}`]);
        expect(azure).toContain(`-property:PublishDir=/tmp/pub${sep}`);
        expect(dotnetTaskArgs('publish', '/repo/Web/Web.csproj', 'Debug', 'FolderProfile').join(' ')).not.toContain('WebPublishMethod');
    });
});

describe('dotnetTaskArgs platform', () => {
    test.each(['build', 'rebuild', 'clean', 'pack'] as const)('%s passes the platform unless it is Any CPU', action => {
        expect(dotnetTaskArgs(action, '/repo/All.sln', 'Debug', undefined, false, 'x64')).toContain('-property:Platform=x64');
        expect(dotnetTaskArgs(action, '/repo/All.sln', 'Debug', undefined, false, 'Any CPU').join(' ')).not.toContain('Platform=');
        expect(dotnetTaskArgs(action, '/repo/All.sln', 'Debug').join(' ')).not.toContain('Platform=');
    });

    test('restore and publish take no platform', () => {
        expect(dotnetTaskArgs('restore', '/repo/All.sln', 'Debug', undefined, false, 'x64')).toEqual(['restore', '/repo/All.sln']);
    });
});

describe('createDotnetTask mapping', () => {
    const model = {
        configurations: ['Debug', 'Release'], platforms: ['Any CPU', 'x64'],
        mappings: { 'Api/Api.csproj': { 'Release|x64': { configuration: 'Debug', platform: 'Any CPU', build: true } } },
    };
    afterEach(() => { env.solution = undefined; env.configuration = 'Debug'; env.platform = 'Any CPU'; });

    test('the build output stays one line per message on Windows: no terminal logger, no wrapping at the console width', () => {
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/All.sln' }) as any;
        expect(task.execution.options.env).toEqual({ MSBUILDTERMINALLOGGER: 'off' });
        expect(task.execution.args).toContain('-consoleLoggerParameters:NoSummary;ForceNoAlign');
    });

    test('a task with an error log: MSBuild also writes its errors there, by a logger of its own (9), after the rest', () => {
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'publish', target: '/repo/Web/Web.csproj', profile: 'P', container: true, errorLog: '/tmp/x/errors.log' }) as any;
        expect(task.execution.args[task.execution.args.length - 1]).toBe('-flp9:LogFile=/tmp/x/errors.log;ErrorsOnly');
        const plain = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'publish', target: '/repo/Web/Web.csproj', profile: 'P' }) as any;
        expect(plain.execution.args.join(' ')).not.toContain('-flp');
    });

    test('a solution opened through a linked folder builds by its real path (#190: MSBuild would restore projects under both spellings)', () => {
        // native: on Windows the long name of a short (8.3) temp folder such as RUNNER~1, as the product resolves it
        const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-link-')));
        try {
            fs.mkdirSync(path.join(root, 'real'));
            fs.writeFileSync(path.join(root, 'real', 'All.sln'), '');
            fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction');
            const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: path.join(root, 'link', 'All.sln') }) as any;
            expect(task.execution.args[1]).toBe(path.join(root, 'real', 'All.sln'));
            expect(task.execution.options.cwd).toBe(path.join(root, 'real'));
            // the task itself is still the solution's as it is open
            expect(task.definition.target).toBe(path.join(root, 'link', 'All.sln'));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    test('a solution target passes the active platform', () => {
        env.platform = 'x64';
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/All.sln' }) as any;
        expect(task.execution.args).toContain('-property:Platform=x64');
    });

    test('a project target builds in the configuration and platform the solution maps it to', () => {
        env.solution = { solutionPath: '/repo/All.sln', projects: new Map(), configurationModel: model };
        env.configuration = 'Release';
        env.platform = 'x64';
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Api/Api.csproj' }) as any;
        expect(task.execution.args.slice(2, 4)).toEqual(['--configuration', 'Debug']);
        expect(task.execution.args.join(' ')).not.toContain('Platform=');

        const other = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Lib/Lib.csproj' }) as any;
        expect(other.execution.args.slice(2, 4)).toEqual(['--configuration', 'Release']);
        expect(other.execution.args).toContain('-property:Platform=x64');
    });

    test('the definition can still pin the configuration of a project', () => {
        env.solution = { solutionPath: '/repo/All.sln', projects: new Map(), configurationModel: model };
        env.configuration = 'Release';
        env.platform = 'x64';
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Api/Api.csproj', configuration: 'Release' }) as any;
        expect(task.execution.args.slice(2, 4)).toEqual(['--configuration', 'Release']);
    });

    test('a build with more properties: the F5 build of a .NET Framework app for x64 (#134)', () => {
        env.solution = undefined;
        const args = (createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Api/Api.csproj', properties: ['-property:RuntimeIdentifier=win-x64'] }) as any).execution.args as string[];
        expect(args).toContain('-property:RuntimeIdentifier=win-x64');
        expect((createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Api/Api.csproj' }) as any).execution.args).not.toContain('-property:RuntimeIdentifier=win-x64');
    });
});

describe('build options (Visual Studio: Tools > Options > Build and Run)', () => {
    afterEach(() => { env.settings = {}; });

    test('every build the extension starts gets them: build, rebuild, clean, pack, publish', () => {
        env.settings = { 'shinobi.build.maxCpuCount': 2, 'shinobi.build.reuseNodes': false };
        for (const action of ['build', 'rebuild', 'clean', 'pack', 'publish'] as const) {
            const args = (createDotnetTask({ type: DOTNET_TASK_TYPE, action, target: '/repo/Api/Api.csproj', profile: 'P' }) as any).execution.args as string[];
            expect({ action, options: args.filter(arg => /^-(maxCpuCount|nodeReuse)/.test(arg)) }).toEqual({ action, options: ['-maxCpuCount:2', '-nodeReuse:false'] });
        }
    });

    test('restore gets none, and the defaults add nothing', () => {
        env.settings = { 'shinobi.build.maxCpuCount': 2 };
        expect((createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'restore', target: '/repo/Api/Api.csproj' }) as any).execution.args).toEqual(['restore', '/repo/Api/Api.csproj']);
        env.settings = {};
        const args = (createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Api/Api.csproj' }) as any).execution.args as string[];
        expect(args.some(arg => /^-(maxCpuCount|nodeReuse)/.test(arg))).toBe(false);
    });
});

describe('createDotnetTask', () => {
    test('builds a shell task with the $msCompile matcher in the build group', () => {
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/Api/Api.csproj' }) as any;
        expect(task.name).toBe('build Api');
        expect(task.source).toBe(DOTNET_TASK_TYPE);
        // A process, not a shell command line: `&`, `;`, `$(` or an apostrophe in a path are just characters (review A5-8)
        expect(task.execution.constructor.name).toBe('ProcessExecution');
        expect(task.execution.command).toBe('dotnet');
        expect(task.execution.options).toEqual({ cwd: '/repo/Api', env: { MSBUILDTERMINALLOGGER: 'off' } });
        expect(task.problemMatchers).toEqual(['$msCompile']);
        expect(task.group).toEqual({ id: 'build' });
        expect(task.scope).toEqual({ name: 'repo', uri: { fsPath: '/repo' } });
    });

    test('the solution build is the default build task', () => {
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/All.slnx' }) as any;
        expect(task.name).toBe('build All');
        expect(task.group).toEqual({ id: 'build', isDefault: true });
    });

    test('uses the active solution configuration unless the definition names one', () => {
        env.configuration = 'Release';
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/All.sln' }) as any;
        expect(task.execution.args).toContain('Release');

        const pinned = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/All.sln', configuration: 'Debug' }) as any;
        expect(pinned.execution.args.slice(2, 4)).toEqual(['--configuration', 'Debug']);
        env.configuration = 'Debug';
    });

    test('restore has no problem matcher', () => {
        const task = createDotnetTask({ type: DOTNET_TASK_TYPE, action: 'restore', target: '/repo/All.sln' }) as any;
        expect(task.problemMatchers).toEqual([]);
    });

    test('keeps the given definition object', () => {
        const definition: DotnetTaskDefinition = { type: DOTNET_TASK_TYPE, action: 'clean', target: '/repo/All.sln' };
        expect((createDotnetTask(definition) as any).definition).toBe(definition);
    });
});

describe('DotnetTaskProvider', () => {
    const provider = new DotnetTaskProvider();

    test('provides no tasks without a solution', () => {
        env.solution = undefined;
        expect(provider.provideTasks()).toEqual([]);
    });

    test('provides every action for the solution and each project', () => {
        env.solution = {
            solutionPath: '/repo/All.sln',
            projects: new Map([['/repo/Domain/Domain.csproj', {}], ['/repo/Api/Api.csproj', {}]]),
        };
        const names = provider.provideTasks().map(t => t.name);
        expect(names).toEqual([
            'build All', 'rebuild All', 'clean All', 'restore All',
            'build Api', 'rebuild Api', 'clean Api', 'restore Api',
            'build Domain', 'rebuild Domain', 'clean Domain', 'restore Domain',
        ]);
    });

    test('resolves a tasks.json task and rejects invalid definitions', () => {
        const definition = { type: DOTNET_TASK_TYPE, action: 'build', target: '/repo/All.sln' };
        const resolved = provider.resolveTask({ definition, scope: { name: 'repo' } } as any) as any;
        expect(resolved.definition).toBe(definition);
        expect(resolved.scope).toEqual({ name: 'repo' });
        expect(provider.resolveTask({ definition: { type: DOTNET_TASK_TYPE, action: 'publish', target: '/x' } } as any)).toBeUndefined();
        expect(provider.resolveTask({ definition: { type: DOTNET_TASK_TYPE, action: 'build' } } as any)).toBeUndefined();
    });
});
