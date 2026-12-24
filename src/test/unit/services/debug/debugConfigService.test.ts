import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { withDotnet } from '../../testSupport/dotnet';

const env = {
    workspacePath: '',
    warnings: [] as string[],
    /** Label the quick pick returns; undefined cancels */
    pick: undefined as string | undefined,
    pickItems: undefined as undefined | { label: string; description?: string }[],
    configuration: 'Debug',
    /** The setting shinobi.debug.console; undefined: its default */
    console: undefined as string | undefined,
    /** The C# and Aspire extensions installed */
    installed: { microsoftCSharp: false, aspireExtension: false },
    /** The AppHosts the Aspire hints were shown for */
    hintsShown: [] as string[],
    /** VS Code's view of launch.json (configuration `launch`); undefined: not readable, nothing to wait for */
    launchConfigurations: undefined as unknown,
    /** VS Code's view of tasks.json (configuration `tasks`) */
    vscodeTasks: undefined as unknown,
    /** What vscode.debug.startDebugging was asked to start */
    started: [] as unknown[],
};

jest.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() { return [{ uri: { fsPath: env.workspacePath } }]; },
        getConfiguration: () => ({ get: (key: string, fallback: unknown) => key === 'console' ? (env.console ?? fallback) : key === 'configurations' ? env.launchConfigurations : key === 'tasks' ? env.vscodeTasks : fallback }),
    },
    debug: {
        startDebugging: async (_folder: unknown, config: unknown) => { env.started.push(config); return true; },
    },
    window: {
        showWarningMessage: async (message: string) => { env.warnings.push(message); },
        showQuickPick: async (items: { label: string }[]) => {
            env.pickItems = items;
            return items.find(item => item.label === env.pick);
        },
    },
}), { virtual: true });

jest.mock('../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: { get active() { return env.configuration; } },
}));

jest.mock('../../../../services/debug/aspire/aspireHints', () => ({
    installedExtensions: () => env.installed,
    showAppHostHints: (projectPath: string) => { env.hintsShown.push(projectPath); },
}));

// The default output path instead of `dotnet msbuild` per launch entry (testSupport/targetPath.ts)
jest.mock('../../../../services/debug/launch/targetFramework', () =>
    require('../../testSupport/targetPath').withoutMsbuild(jest.requireActual('../../../../services/debug/launch/targetFramework')));

// F5 on Windows builds an app the SDK makes x86 by itself for x64 (#134): what MSBuild would answer, set per test
const x64Debug = { targetPath: undefined as string | undefined };
jest.mock('../../../../services/debug/launch/x64Debug', () => ({
    ...jest.requireActual('../../../../services/debug/launch/x64Debug'),
    x64DebugTargetPath: async () => x64Debug.targetPath,
}));

import { waitFor } from '@testing-library/react';
import { targetPathFromMsbuild } from '../../testSupport/targetPath';
import { DebugConfigService } from '../../../../services/debug/debugConfigService';
import { parseJsonc } from '../../../../core/jsonc';

describe('DebugConfigService.updateStartupConfiguration', () => {
    let launchJsonPath: string;
    let tasksJsonPath: string;
    let projectPath: string;

    beforeEach(() => {
        env.workspacePath = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'debugconfig-')));
        env.warnings = [];
        env.pick = undefined;
        env.pickItems = undefined;
        env.configuration = 'Debug';
        env.console = undefined;
        env.launchConfigurations = undefined;
        fs.mkdirSync(path.join(env.workspacePath, '.vscode'));
        fs.mkdirSync(path.join(env.workspacePath, 'App'));
        projectPath = path.join(env.workspacePath, 'App', 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');
        launchJsonPath = path.join(env.workspacePath, '.vscode', 'launch.json');
        tasksJsonPath = path.join(env.workspacePath, '.vscode', 'tasks.json');
    });

    afterEach(() => {
        fs.rmSync(env.workspacePath, { recursive: true, force: true });
    });

    it('keeps comments and other configurations in launch.json and tasks.json', async () => {
        fs.writeFileSync(launchJsonPath, `{
    // Use IntelliSense to learn about possible attributes.
    "version": "0.2.0",
    "configurations": [
        {
            "name": "Attach", // attach to a running process
            "type": "coreclr",
            "request": "attach",
        },
    ]
}`);
        fs.writeFileSync(tasksJsonPath, `{
    "version": "2.0.0",
    "tasks": [
        // my build task
        { "label": "build", "command": "dotnet", "args": ["build"] }
    ]
}`);

        await DebugConfigService.updateStartupConfiguration(projectPath);

        const launchText = fs.readFileSync(launchJsonPath, 'utf8');
        expect(launchText).toContain('// Use IntelliSense to learn about possible attributes.');
        expect(launchText).toContain('// attach to a running process');
        const configs = parseJsonc(launchText).value.configurations;
        expect(configs.map((c: any) => c.name)).toEqual(['Startup', 'Attach']);
        expect(configs[0].program).toBe('${workspaceFolder}/App/bin/Debug/net10.0/App.dll');

        const tasksText = fs.readFileSync(tasksJsonPath, 'utf8');
        expect(tasksText).toContain('// my build task');
        expect(parseJsonc(tasksText).value.tasks.map((t: any) => t.label)).toEqual(['build', 'StartupPreBuild']);

        expect(fs.existsSync(`${launchJsonPath}.backup`)).toBe(false);
        expect(DebugConfigService.getStartupProject()).toBe(projectPath);
        expect(DebugConfigService.getActiveFramework()).toBe('net10.0');
    });

    // #105: F5 right after Set as Startup Project, before VS Code had read the new launch.json, got the C# extension's "Required assets" question
    it('resolves only once VS Code has read the Startup configuration, after launch.json and tasks.json are written', async () => {
        env.launchConfigurations = [];
        let done = false;
        const update = DebugConfigService.updateStartupConfiguration(projectPath).then(result => { done = true; return result; });
        const deadline = Date.now() + 10000;
        while (!(fs.existsSync(launchJsonPath) && /"Startup"/.test(fs.readFileSync(launchJsonPath, 'utf8'))) && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        expect(fs.readFileSync(tasksJsonPath, 'utf8')).toContain('StartupPreBuild');
        await new Promise(resolve => setTimeout(resolve, 300)); // deliberate: checks that the update keeps waiting while VS Code has not read the Startup configuration
        expect(done).toBe(false);
        env.launchConfigurations = [{ name: 'Startup' }];
        expect(await update).toBe(true);
    });

    it.each([
        [undefined, 'integratedTerminal'],
        ['externalTerminal', 'externalTerminal'],
        ['internalConsole', 'internalConsole'],
        ['nonsense', 'integratedTerminal'],
    ])('the Startup configuration uses the console setting (%s): %s', async (setting, expected) => {
        env.console = setting;
        await DebugConfigService.updateStartupConfiguration(projectPath);
        expect(parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0].console).toBe(expected);
    });

    describe("a user's own properties of Startup and StartupPreBuild survive a rewrite", () => {
        const startup = () => parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0];
        const startupTask = () => parseJsonc(fs.readFileSync(tasksJsonPath, 'utf8')).value.tasks[0];
        const addToStartup = (extra: string) => fs.writeFileSync(launchJsonPath,
            fs.readFileSync(launchJsonPath, 'utf8').replace('"name": "Startup",', `"name": "Startup",\n            ${extra}`));

        beforeEach(async () => {
            fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFrameworks>net8.0;net10.0</TargetFrameworks></PropertyGroup></Project>');
            await DebugConfigService.updateStartupConfiguration(projectPath, 'net10.0');
            addToStartup('// step into framework code\n            "justMyCode": false,\n            "env": { "MY_VAR": "1" },\n            "requireExactSource": false,');
        });

        it('Set as Startup Project on another project', async () => {
            const other = path.join(env.workspacePath, 'Other', 'Other.csproj');
            fs.mkdirSync(path.dirname(other));
            fs.writeFileSync(other, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');

            await DebugConfigService.updateStartupConfiguration(other, undefined, true);

            const config = startup();
            expect(config.program).toBe('${workspaceFolder}/Other/bin/Debug/net10.0/Other.dll');
            expect(config.cwd).toBe('${workspaceFolder}/Other');
            expect(config).toEqual(expect.objectContaining({ justMyCode: false, env: { MY_VAR: '1' }, requireExactSource: false }));
            expect(fs.readFileSync(launchJsonPath, 'utf8')).toContain('// step into framework code');
        });

        it('switching the framework', async () => {
            await DebugConfigService.updateStartupConfiguration(projectPath, 'net8.0');

            expect(startup().program).toBe('${workspaceFolder}/App/bin/Debug/net8.0/App.dll');
            expect(startup().justMyCode).toBe(false);
        });

        it('changing shinobi.debug.console', async () => {
            env.console = 'externalTerminal';
            await DebugConfigService.refreshStartupConfiguration();

            expect(startup().console).toBe('externalTerminal');
            expect(startup().justMyCode).toBe(false);
        });

        it('a launch profile chosen later removes the args the extension wrote, choosing none puts them back', async () => {
            expect(startup().args).toEqual([]);
            fs.mkdirSync(path.join(env.workspacePath, 'App', 'Properties'));
            fs.writeFileSync(path.join(env.workspacePath, 'App', 'Properties', 'launchSettings.json'), JSON.stringify({ profiles: { App: { commandName: 'Project' } } }));

            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            expect(startup().launchSettingsProfile).toBe('App');
            expect(startup()).not.toHaveProperty('args');
            expect(startup().justMyCode).toBe(false);

            fs.rmSync(path.join(env.workspacePath, 'App', 'Properties'), { recursive: true });
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            expect(startup()).not.toHaveProperty('launchSettingsProfile');
            expect(startup().args).toEqual([]);
            expect(startup().env).toEqual({ MY_VAR: '1' });
        });

        it("a property the extension writes is set back to the extension's value", async () => {
            const text = fs.readFileSync(launchJsonPath, 'utf8');
            fs.writeFileSync(launchJsonPath, text.replace('"stopAtEntry": false', '"stopAtEntry": true'));

            await DebugConfigService.updateStartupConfiguration(projectPath, 'net8.0');

            expect(startup().stopAtEntry).toBe(false);
        });

        it("the StartupPreBuild task keeps a user's own properties", async () => {
            fs.writeFileSync(tasksJsonPath, fs.readFileSync(tasksJsonPath, 'utf8').replace('"label": "StartupPreBuild",', '"label": "StartupPreBuild",\n            "dependsOn": "npm: build",'));

            await DebugConfigService.updateStartupConfiguration(projectPath, 'net8.0');

            expect(startupTask().args).toContain('net8.0');
            expect(startupTask().dependsOn).toBe('npm: build');
        });
    });

    it('writes in the order asked for when the earlier one is slower (review A5-7)', async () => {
        const other = path.join(env.workspacePath, 'Other', 'Other.csproj');
        fs.mkdirSync(path.dirname(other));
        fs.writeFileSync(other, '<Project />');
        jest.spyOn(DebugConfigService as any, 'launchConfiguration').mockImplementation(async (project: any) => {
            await new Promise(resolve => setTimeout(resolve, String(project).endsWith('App.csproj') ? 300 : 10)); // deliberate: MSBuild's answer takes a moment, one project's much longer
            return { config: { name: 'Startup', type: 'coreclr', request: 'launch', program: String(project) }, framework: 'net10.0', configuration: 'Debug', platform: undefined };
        });

        await Promise.all([DebugConfigService.updateStartupConfiguration(projectPath), DebugConfigService.updateStartupConfiguration(other)]);

        expect(parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0].program).toBe(other);
        expect(DebugConfigService.getStartupProject()).toBe(other);
        jest.restoreAllMocks();
    });

    it('a refresh asked for while Set as Startup Project is writing keeps the new startup project (it read the old one back)', async () => {
        const other = path.join(env.workspacePath, 'Other', 'Other.csproj');
        fs.mkdirSync(path.dirname(other));
        fs.writeFileSync(other, '<Project />');
        const asked = jest.spyOn(DebugConfigService as any, 'launchConfiguration').mockImplementation(async (project: any) => {
            await new Promise(resolve => setTimeout(resolve, String(project).endsWith('Other.csproj') ? 300 : 10)); // deliberate: MSBuild's answer takes a moment, one project's much longer
            return { config: { name: 'Startup', type: 'coreclr', request: 'launch', program: String(project) }, framework: 'net10.0', configuration: 'Debug', platform: undefined };
        });
        await DebugConfigService.updateStartupConfiguration(projectPath);

        // Set as Startup Project waits for MSBuild before it writes; a refresh (the solution file changed) comes meanwhile
        const chosen = DebugConfigService.updateStartupConfiguration(other);
        await waitFor(() => expect(asked.mock.calls.map(call => call[0])).toContain(other));
        await Promise.all([chosen, DebugConfigService.refreshStartupConfiguration()]);

        expect(DebugConfigService.getStartupProject()).toBe(other);
        expect(parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0].program).toBe(other);
        jest.restoreAllMocks();
    });

    it('a refresh does not write the startup project back over launch.json and tasks.json written from outside while it waited for MSBuild', async () => {
        const other = path.join(env.workspacePath, 'Other', 'Other.csproj');
        fs.mkdirSync(path.dirname(other));
        fs.writeFileSync(other, '<Project />');
        let slow = false;
        const asked = jest.spyOn(DebugConfigService as any, 'launchConfiguration').mockImplementation(async (project: any) => {
            await new Promise(resolve => setTimeout(resolve, slow && String(project).endsWith('App.csproj') ? 300 : 10)); // deliberate: MSBuild's answer takes a moment, one project's much longer
            return { config: { name: 'Startup', type: 'coreclr', request: 'launch', program: String(project) }, framework: 'net10.0', configuration: 'Debug', platform: undefined };
        });
        // Other's files, as a git checkout or another editor writes them later
        await DebugConfigService.updateStartupConfiguration(other);
        const otherFiles = { launch: fs.readFileSync(launchJsonPath, 'utf8'), tasks: fs.readFileSync(tasksJsonPath, 'utf8') };
        await DebugConfigService.updateStartupConfiguration(projectPath);

        // A refresh (the solution file was parsed) reads App and waits for MSBuild; the files are switched to Other meanwhile
        slow = true;
        const before = asked.mock.calls.length;
        const refresh = DebugConfigService.refreshStartupConfiguration();
        await waitFor(() => expect(asked.mock.calls.length).toBeGreaterThan(before));
        fs.writeFileSync(tasksJsonPath, otherFiles.tasks);
        fs.writeFileSync(launchJsonPath, otherFiles.launch);
        await refresh;

        expect(DebugConfigService.getStartupProject()).toBe(other);
        expect(parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0].program).toBe(other);
        jest.restoreAllMocks();
    });

    it('builds and runs the active configuration', async () => {
        env.configuration = 'Release';
        await DebugConfigService.updateStartupConfiguration(projectPath);

        const [config] = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations;
        expect(config.program).toBe('${workspaceFolder}/App/bin/Release/net10.0/App.dll');
        const [task] = parseJsonc(fs.readFileSync(tasksJsonPath, 'utf8')).value.tasks;
        expect(task.args.slice(0, 6)).toEqual(['build', path.join('App', 'App.csproj'), '--framework', 'net10.0', '--configuration', 'Release']);
        expect(DebugConfigService.getStartupProject()).toBe(projectPath);
        expect(DebugConfigService.getActiveFramework()).toBe('net10.0');
    });

    withDotnet('takes the output path from MSBuild, e.g. the artifacts layout', async () => {
        fs.writeFileSync(path.join(env.workspacePath, 'Directory.Build.props'),
            '<Project><PropertyGroup><UseArtifactsOutput>true</UseArtifactsOutput><AssemblyName>Renamed</AssemblyName></PropertyGroup></Project>');

        targetPathFromMsbuild.enabled = true;
        try {
            await DebugConfigService.updateStartupConfiguration(projectPath);
        } finally {
            targetPathFromMsbuild.enabled = false;
        }

        const [config] = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations;
        expect(config.program).toBe('${workspaceFolder}/artifacts/bin/App/debug/Renamed.dll');
        expect(DebugConfigService.getStartupProject()).toBe(projectPath);
    });

    it('refreshing rewrites the startup configuration for the current configuration', async () => {
        await DebugConfigService.updateStartupConfiguration(projectPath);
        env.configuration = 'Release';

        await DebugConfigService.refreshStartupConfiguration();

        const [config] = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations;
        expect(config.program).toBe('${workspaceFolder}/App/bin/Release/net10.0/App.dll');
    });

    it('refreshing without a startup project writes nothing', async () => {
        await DebugConfigService.refreshStartupConfiguration();
        expect(fs.existsSync(launchJsonPath)).toBe(false);
    });

    it('reads startup configurations written before the configuration was part of the task', () => {
        fs.writeFileSync(launchJsonPath, JSON.stringify({ configurations: [{ name: 'Startup', type: 'coreclr', program: '${workspaceFolder}/App/bin/Debug/net10.0/App.dll' }] }));
        fs.writeFileSync(tasksJsonPath, JSON.stringify({ tasks: [{ label: 'StartupPreBuild', args: ['build', 'App/App.csproj', '--framework', 'net10.0', '/property:GenerateFullPaths=true'] }] }));

        expect(DebugConfigService.getStartupProject()).toBe(projectPath);
        expect(DebugConfigService.getActiveFramework()).toBe('net10.0');
    });

    it('leaves a launch.json with syntax errors untouched and warns', async () => {
        const broken = '{ "configurations": [ { "name": "Attach" ';
        fs.writeFileSync(launchJsonPath, broken);

        await DebugConfigService.updateStartupConfiguration(projectPath);

        expect(fs.readFileSync(launchJsonPath, 'utf8')).toBe(broken);
        expect(env.warnings).toEqual([expect.stringContaining('launch.json has syntax errors')]);
    });

    it('creates launch.json and tasks.json when missing', async () => {
        await DebugConfigService.updateStartupConfiguration(projectPath);

        expect(parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations.map((c: any) => c.name)).toEqual(['Startup']);
        expect(parseJsonc(fs.readFileSync(tasksJsonPath, 'utf8')).value.tasks.map((t: any) => t.label)).toEqual(['StartupPreBuild']);
    });

    it('keeps StartupPreBuild out of the build group so Ctrl+Shift+B builds the solution', async () => {
        await DebugConfigService.updateStartupConfiguration(projectPath);

        const [task] = parseJsonc(fs.readFileSync(tasksJsonPath, 'utf8')).value.tasks;
        expect(task.group).toBeUndefined();
    });

    it('does not rewrite files that are already up to date', async () => {
        await DebugConfigService.updateStartupConfiguration(projectPath);
        const before = fs.statSync(launchJsonPath).mtimeMs;
        fs.utimesSync(launchJsonPath, new Date(0), new Date(0));

        await DebugConfigService.updateStartupConfiguration(projectPath);

        expect(fs.statSync(launchJsonPath).mtimeMs).not.toBe(before);
        expect(fs.statSync(launchJsonPath).mtimeMs).toBe(0);
    });

    describe("the startup project's target frameworks change (GitHub issue #57)", () => {
        const writeFrameworks = (frameworks: string) => fs.writeFileSync(projectPath,
            `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><${frameworks.includes(';') ? 'TargetFrameworks' : 'TargetFramework'}>${frameworks}</${frameworks.includes(';') ? 'TargetFrameworks' : 'TargetFramework'}></PropertyGroup></Project>`);
        const startup = () => parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0];

        it('F5 moves to the newest framework when no framework was chosen (a single net48 project made net48;net10.0)', async () => {
            writeFrameworks('net48');
            await DebugConfigService.updateStartupConfiguration(projectPath);
            expect(DebugConfigService.getActiveFramework()).toBe('net48');

            writeFrameworks('net48;net10.0');
            await DebugConfigService.startupFrameworksChanged(projectPath, undefined);

            expect(DebugConfigService.getActiveFramework()).toBe('net10.0');
            expect(startup().type).toBe('coreclr');
            expect(startup().program).toBe('${workspaceFolder}/App/bin/Debug/net10.0/App.dll');
        });

        it('keeps the framework chosen with Select Framework when the project still targets it', async () => {
            writeFrameworks('net10.0;net8.0');
            await DebugConfigService.updateStartupConfiguration(projectPath, 'net8.0');

            writeFrameworks('net10.0;net8.0;net9.0');
            await DebugConfigService.startupFrameworksChanged(projectPath, 'net8.0');

            expect(DebugConfigService.getActiveFramework()).toBe('net8.0');
        });

        it('a chosen framework the project no longer targets gives way to the newest', async () => {
            writeFrameworks('net10.0;net8.0');
            await DebugConfigService.updateStartupConfiguration(projectPath, 'net8.0');

            writeFrameworks('net10.0;net9.0');
            await DebugConfigService.startupFrameworksChanged(projectPath, 'net8.0');

            expect(DebugConfigService.getActiveFramework()).toBe('net10.0');
        });

        it('another project than the startup project changes nothing', async () => {
            await DebugConfigService.updateStartupConfiguration(projectPath);
            const before = fs.readFileSync(tasksJsonPath, 'utf8');

            await DebugConfigService.startupFrameworksChanged(path.join(env.workspacePath, 'Other', 'Other.csproj'), undefined);

            expect(fs.readFileSync(tasksJsonPath, 'utf8')).toBe(before);
        });
    });

    describe('launch profiles', () => {
        const writeLaunchSettings = (profiles: Record<string, object>) => {
            fs.mkdirSync(path.join(env.workspacePath, 'App', 'Properties'));
            fs.writeFileSync(path.join(env.workspacePath, 'App', 'Properties', 'launchSettings.json'), JSON.stringify({ profiles }));
        };
        const startup = () => parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0];

        beforeEach(() => writeLaunchSettings({
            http: { commandName: 'Project', launchBrowser: true, launchUrl: 'launch-info', applicationUrl: 'http://localhost:5181', environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } },
            https: { commandName: 'Project', launchBrowser: true, applicationUrl: 'https://localhost:7275;http://localhost:5181' },
            'Staging (no browser)': { commandName: 'Project', launchBrowser: false, applicationUrl: 'http://localhost:5190', commandLineArgs: '--Greeting hi' },
            'IIS Express': { commandName: 'IISExpress', launchBrowser: true },
        }));

        it('asks which Project profile to use and lets the debugger apply it', async () => {
            env.pick = 'Staging (no browser)';
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

            expect(env.pickItems?.map(item => [item.label, item.description])).toEqual([
                ['http', 'http://localhost:5181'],
                ['https', 'https://localhost:7275;http://localhost:5181'],
                ['Staging (no browser)', 'http://localhost:5190'],
            ]);
            const config = startup();
            expect(config.launchSettingsProfile).toBe('Staging (no browser)');
            // The profile's args and environment come from launchSettings.json at launch time
            expect(config.args).toBeUndefined();
            expect(config.env).toBeUndefined();
            expect(config.serverReadyAction).toBeUndefined();
        });

        it('opens the browser at the launchUrl for profiles with launchBrowser', async () => {
            env.pick = 'http';
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

            expect(startup().serverReadyAction).toEqual({
                action: 'openExternally',
                pattern: '\\bNow listening on:\\s+(https?://\\S+)',
                uriFormat: '%s/launch-info',
            });
        });

        it('opens the listening URL itself without a launchUrl', async () => {
            env.pick = 'https';
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            expect(startup().serverReadyAction.uriFormat).toBe('%s');
        });

        it("turns the C# extension's own blocking certificate dialog off where it would show it (serverReadyAction), ours tells instead", async () => {
            env.pick = 'https';
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            expect(startup().checkForDevCert).toBe(false);
        });

        it('writes no checkForDevCert for a profile without a browser, where the C# extension does not check', async () => {
            env.pick = 'Staging (no browser)';
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            expect(startup()).not.toHaveProperty('checkForDevCert');
        });

        it('cancelling the profile choice changes nothing', async () => {
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            expect(fs.existsSync(launchJsonPath)).toBe(false);
        });

        it('keeps the chosen profile when the configuration is rewritten, e.g. for another framework', async () => {
            env.pick = 'Staging (no browser)';
            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
            env.pickItems = undefined;

            await DebugConfigService.updateStartupConfiguration(projectPath, 'net10.0');

            expect(env.pickItems).toBeUndefined();
            expect(startup().launchSettingsProfile).toBe('Staging (no browser)');
        });

        it('offers a profile choice only for several Project profiles', () => {
            expect(DebugConfigService.hasLaunchProfileChoice(projectPath)).toBe(true);

            fs.rmSync(path.join(env.workspacePath, 'App', 'Properties'), { recursive: true });
            writeLaunchSettings({ App: { commandName: 'Project' }, Docker: { commandName: 'Docker' } });
            expect(DebugConfigService.hasLaunchProfileChoice(projectPath)).toBe(false);
        });

        it('changing the profile of the startup project marks the current one and keeps the framework', async () => {
            fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFrameworks>net8.0;net10.0</TargetFrameworks></PropertyGroup></Project>');
            env.pick = 'http';
            await DebugConfigService.updateStartupConfiguration(projectPath, 'net8.0', true);

            env.pick = 'https';
            await DebugConfigService.chooseLaunchProfile(projectPath);

            expect(env.pickItems?.map(item => item.description)).toEqual([
                'http://localhost:5181 (current)',
                'https://localhost:7275;http://localhost:5181',
                'http://localhost:5190',
            ]);
            expect(startup().launchSettingsProfile).toBe('https');
            expect(startup().program).toBe('${workspaceFolder}/App/bin/Debug/net8.0/App.dll');
        });

        it('uses the only Project profile without asking', async () => {
            fs.rmSync(path.join(env.workspacePath, 'App', 'Properties'), { recursive: true });
            writeLaunchSettings({ App: { commandName: 'Project' }, Docker: { commandName: 'Docker' } });

            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

            expect(env.pickItems).toBeUndefined();
            expect(startup().launchSettingsProfile).toBe('App');
        });

        it('without launch profiles the configuration has none', async () => {
            fs.rmSync(path.join(env.workspacePath, 'App', 'Properties'), { recursive: true });

            await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

            expect(env.pickItems).toBeUndefined();
            expect(startup().launchSettingsProfile).toBeUndefined();
            expect(startup().args).toEqual([]);
        });
    });
});

describe('DebugConfigService: launch.json that is not ours (review A5-5, A5-6)', () => {
    let launchJsonPath: string;
    let tasksJsonPath: string;
    let projectPath: string;

    beforeEach(() => {
        env.workspacePath = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'debugconfig-')));
        env.warnings = [];
        fs.mkdirSync(path.join(env.workspacePath, '.vscode'));
        fs.mkdirSync(path.join(env.workspacePath, 'App'));
        projectPath = path.join(env.workspacePath, 'App', 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');
        launchJsonPath = path.join(env.workspacePath, '.vscode', 'launch.json');
        tasksJsonPath = path.join(env.workspacePath, '.vscode', 'tasks.json');
    });
    afterEach(() => fs.rmSync(env.workspacePath, { recursive: true, force: true }));

    it("Set as Startup Project keeps the configurations a user's own Startup compound lists", async () => {
        fs.writeFileSync(launchJsonPath, JSON.stringify({
            version: '0.2.0',
            configurations: [
                { name: 'Frontend', type: 'node', request: 'launch', program: 'server.js' },
                { name: 'Backend', type: 'coreclr', request: 'launch', program: 'x.dll' },
            ],
            compounds: [{ name: 'Startup', configurations: ['Frontend', 'Backend'] }],
        }));

        await DebugConfigService.updateStartupConfiguration(projectPath);

        const names = parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations.map((config: any) => config.name);
        expect(names).toEqual(expect.arrayContaining(['Startup', 'Frontend', 'Backend']));
    });

    it('with a syntax error in launch.json the startup project is not switched in tasks.json either', async () => {
        await DebugConfigService.updateStartupConfiguration(projectPath);
        const tasksBefore = fs.readFileSync(tasksJsonPath, 'utf8');
        const other = path.join(env.workspacePath, 'Other', 'Other.csproj');
        fs.mkdirSync(path.dirname(other));
        fs.writeFileSync(other, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');
        fs.writeFileSync(launchJsonPath, '{ "configurations": [ { "name": "Startup" } { "name": "x" } ] }');

        const result = await DebugConfigService.updateStartupConfiguration(other);

        expect(result).toBe(false);
        expect(fs.readFileSync(tasksJsonPath, 'utf8')).toBe(tasksBefore);
        expect(env.warnings).toEqual([expect.stringContaining('launch.json has syntax errors')]);
    });
});

describe('DebugConfigService: an Aspire AppHost as the startup project', () => {
    let launchJsonPath: string;
    let projectPath: string;
    const startup = () => parseJsonc(fs.readFileSync(launchJsonPath, 'utf8')).value.configurations[0];

    beforeEach(() => {
        env.workspacePath = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'debugconfig-')));
        env.warnings = [];
        env.pick = undefined;
        env.pickItems = undefined;
        env.configuration = 'Debug';
        env.installed = { microsoftCSharp: false, aspireExtension: false };
        env.hintsShown = [];
        fs.mkdirSync(path.join(env.workspacePath, '.vscode'));
        fs.mkdirSync(path.join(env.workspacePath, 'Shop.AppHost', 'Properties'), { recursive: true });
        projectPath = path.join(env.workspacePath, 'Shop.AppHost', 'Shop.AppHost.csproj');
        // dotnet new aspire-starter (Aspire 17.0.2)
        fs.writeFileSync(projectPath, `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup>
  <ItemGroup><PackageReference Include="Aspire.Hosting.AppHost" Version="17.0.2" /></ItemGroup>
</Project>`);
        fs.writeFileSync(path.join(env.workspacePath, 'Shop.AppHost', 'Properties', 'launchSettings.json'), JSON.stringify({
            profiles: {
                https: { commandName: 'Project', launchBrowser: true, applicationUrl: 'https://localhost:17245;http://localhost:15287' },
                http: { commandName: 'Project', launchBrowser: true, applicationUrl: 'http://localhost:15287' },
            },
        }));
        launchJsonPath = path.join(env.workspacePath, '.vscode', 'launch.json');
    });
    afterEach(() => fs.rmSync(env.workspacePath, { recursive: true, force: true }));

    it('as a coreclr program the browser opens the dashboard logged in: its login URL with the token, not the first "Now listening on"', async () => {
        env.pick = 'https';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

        expect(startup()).toMatchObject({ type: 'coreclr', launchSettingsProfile: 'https', program: '${workspaceFolder}/Shop.AppHost/bin/Debug/net10.0/Shop.AppHost.dll' });
        expect(startup().serverReadyAction).toEqual({ action: 'openExternally', pattern: '\\bLogin to the dashboard at\\s+(https?://\\S+)', uriFormat: '%s' });
        expect(startup().checkForDevCert).toBe(false);
    });

    it("with Microsoft's C# and Aspire extensions it is the Aspire extension's configuration, which debugs the services too", async () => {
        env.installed = { microsoftCSharp: true, aspireExtension: true };
        env.pick = 'https';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

        expect(startup()).toEqual({
            name: 'Startup', type: 'aspire', request: 'launch', program: '${workspaceFolder}/Shop.AppHost/Shop.AppHost.csproj',
            launchProfile: 'https', dashboardBrowser: 'openExternalBrowser', preLaunchTask: 'StartupPreBuild',
        });
        // The rest of the extension still sees the startup project, its framework and its profile
        expect(DebugConfigService.getStartupProject()).toBe(projectPath);
        expect(DebugConfigService.getActiveFramework()).toBe('net10.0');
        expect(DebugConfigService.getStartupLaunchProfile()).toBe('https');
        expect(DebugConfigService.startLaunchProfile(projectPath)?.name).toBe('https');
    });

    it('keeps the chosen profile of an aspire configuration when it is rewritten, and marks it as the current one', async () => {
        env.installed = { microsoftCSharp: true, aspireExtension: true };
        env.pick = 'http';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
        await DebugConfigService.refreshStartupConfiguration();
        expect(startup().launchProfile).toBe('http');

        env.pick = 'https';
        await DebugConfigService.chooseLaunchProfile(projectPath);
        expect(env.pickItems?.map(item => item.description)).toEqual(['https://localhost:17245;http://localhost:15287', 'http://localhost:15287 (current)']);
        expect(startup().launchProfile).toBe('https');
    });

    it('a refresh switches the configuration when the Aspire extension is installed or removed, keeping the profile', async () => {
        env.pick = 'http';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
        expect(startup().type).toBe('coreclr');

        env.installed = { microsoftCSharp: true, aspireExtension: true };
        await DebugConfigService.refreshStartupConfiguration();
        expect(startup()).toMatchObject({ type: 'aspire', launchProfile: 'http' });

        env.installed = { microsoftCSharp: false, aspireExtension: true };
        await DebugConfigService.refreshStartupConfiguration();
        expect(startup()).toMatchObject({ type: 'coreclr', launchSettingsProfile: 'http' });
    });

    it('a profile given without asking wins over the one the previous startup project used (Add Aspire Orchestrator Support)', async () => {
        env.pick = 'http';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
        env.pickItems = undefined;

        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, false, 'https');

        expect(env.pickItems).toBeUndefined();
        expect(startup().launchSettingsProfile).toBe('https');
    });

    it('Set as Startup Project shows the Aspire hints (missing CLI, the Aspire extension); a refresh does not', async () => {
        env.pick = 'https';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);
        expect(env.hintsShown).toEqual([projectPath]);

        await DebugConfigService.updateStartupConfiguration(projectPath, 'net10.0');
        expect(env.hintsShown).toEqual([projectPath]);
    });

    it('a project that is no AppHost gets neither the aspire configuration nor the hints', async () => {
        env.installed = { microsoftCSharp: true, aspireExtension: true };
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>');
        env.pick = 'https';
        await DebugConfigService.updateStartupConfiguration(projectPath, undefined, true);

        expect(startup().type).toBe('coreclr');
        expect(startup().serverReadyAction.pattern).toContain('Now listening on');
        expect(env.hintsShown).toEqual([]);
    });
});

describe('DebugConfigService: the Startup of a .NET Framework app the SDK builds for x86 by itself (Windows, #134)', () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const architecture = process.env.PROCESSOR_ARCHITECTURE;
    let projectPath: string;
    const read = (file: string) => parseJsonc(fs.readFileSync(path.join(env.workspacePath, '.vscode', file), 'utf8')).value;

    beforeEach(() => {
        Object.defineProperty(process, 'platform', { value: 'win32' });
        process.env.PROCESSOR_ARCHITECTURE = 'AMD64';
        env.workspacePath = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'debugconfig-x64-')));
        env.launchConfigurations = undefined;
        fs.mkdirSync(path.join(env.workspacePath, '.vscode'));
        fs.mkdirSync(path.join(env.workspacePath, 'App'));
        projectPath = path.join(env.workspacePath, 'App', 'App.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net48</TargetFramework></PropertyGroup></Project>');
        x64Debug.targetPath = path.join(env.workspacePath, 'App', 'bin', 'Debug', 'net48', 'win-x64', 'App.exe');
    });

    afterEach(() => {
        Object.defineProperty(process, 'platform', platform);
        if (architecture === undefined) { delete process.env.PROCESSOR_ARCHITECTURE; } else { process.env.PROCESSOR_ARCHITECTURE = architecture; }
        fs.rmSync(env.workspacePath, { recursive: true, force: true });
    });

    it('F5 builds and debugs it for x64 in win-x64; Ctrl+F5 has the normal build; nothing goes into the project', async () => {
        const project = fs.readFileSync(projectPath, 'utf8');
        await DebugConfigService.updateStartupConfiguration(projectPath);

        const startup = read('launch.json').configurations.find((c: any) => c.name === 'Startup');
        expect(startup).toEqual(expect.objectContaining({ type: 'clr', program: '${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe', preLaunchTask: 'StartupPreBuild' }));
        const tasks = read('tasks.json').tasks;
        expect(tasks.map((task: any) => task.label)).toEqual(['StartupPreBuild', 'StartupPreBuild (without debugging)']);
        expect(tasks[0].args).toContain('-property:RuntimeIdentifier=win-x64');
        expect(tasks[1].args).not.toContain('-property:RuntimeIdentifier=win-x64');
        expect(fs.readFileSync(projectPath, 'utf8')).toBe(project);
    });

    it('once it no longer needs one (its packages changed, or the user chose x86): the normal build again, the second task goes', async () => {
        await DebugConfigService.updateStartupConfiguration(projectPath);
        x64Debug.targetPath = undefined;
        await DebugConfigService.updateStartupConfiguration(projectPath);

        expect(read('launch.json').configurations.find((c: any) => c.name === 'Startup').program).toBe('${workspaceFolder}/App/bin/Debug/net48/App.exe');
        expect(read('tasks.json').tasks.map((task: any) => task.label)).toEqual(['StartupPreBuild']);
        expect(read('tasks.json').tasks[0].args).not.toContain('-property:RuntimeIdentifier=win-x64');
    });

    describe('F5 refused an x86 program of Startup (retryStartupForX64)', () => {
        const folder = () => ({ uri: { fsPath: env.workspacePath } }) as any;
        /** VS Code has read the files as they are on disk */
        const vscodeReads = () => {
            env.launchConfigurations = read('launch.json').configurations;
            env.vscodeTasks = read('tasks.json').tasks;
        };
        beforeEach(() => { env.started = []; env.vscodeTasks = undefined; });

        it('the SDK made the app x86 since Startup was written: Startup for x64, started again once VS Code has read it', async () => {
            x64Debug.targetPath = undefined;
            await DebugConfigService.updateStartupConfiguration(projectPath);
            x64Debug.targetPath = path.join(env.workspacePath, 'App', 'bin', 'Debug', 'net48', 'win-x64', 'App.exe');
            const retried = DebugConfigService.retryStartupForX64(folder());
            await waitFor(() => expect(read('tasks.json').tasks[0].args).toContain('-property:RuntimeIdentifier=win-x64'));
            expect(env.started).toEqual([]);
            vscodeReads();

            expect(await retried).toBe(true);
            expect(env.started).toEqual(['Startup']);
            expect(read('launch.json').configurations.find((c: any) => c.name === 'Startup').program).toBe('${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe');
        });

        it('x86 is the user\'s (no x64 build after the rewrite): not started again', async () => {
            x64Debug.targetPath = undefined;
            await DebugConfigService.updateStartupConfiguration(projectPath);
            expect(await DebugConfigService.retryStartupForX64(folder())).toBe(false);
            expect(env.started).toEqual([]);
        });

        it('the saved project file wrote Startup for x64 while F5 ran the old one (Windows CI, run 51429330157): started again', async () => {
            x64Debug.targetPath = path.join(env.workspacePath, 'App', 'bin', 'Debug', 'net48', 'win-x64', 'App.exe');
            await DebugConfigService.updateStartupConfiguration(projectPath);
            vscodeReads();
            expect(await DebugConfigService.retryStartupForX64(folder())).toBe(true);
            expect(env.started).toEqual(['Startup']);
        });
    });

    describe('the startup project\'s file changed (startupProjectFileChanged)', () => {
        afterEach(() => jest.useRealTimers());
        const program = () => read('launch.json').configurations.find((c: any) => c.name === 'Startup').program;

        it('writes Startup again once the saves are over: packages with native files added make F5 build for x64', async () => {
            x64Debug.targetPath = undefined;
            await DebugConfigService.updateStartupConfiguration(projectPath);
            x64Debug.targetPath = path.join(env.workspacePath, 'App', 'bin', 'Debug', 'net48', 'win-x64', 'App.exe');
            jest.useFakeTimers();
            DebugConfigService.startupProjectFileChanged(projectPath);
            DebugConfigService.startupProjectFileChanged(projectPath);
            jest.advanceTimersByTime(999);
            expect(program()).toBe('${workspaceFolder}/App/bin/Debug/net48/App.exe');
            jest.advanceTimersByTime(1);
            jest.useRealTimers();
            await waitFor(() => expect(program()).toBe('${workspaceFolder}/App/bin/Debug/net48/win-x64/App.exe'));
        });

        it('leaves Startup alone for other project files, and outside x64 Windows', async () => {
            x64Debug.targetPath = undefined;
            await DebugConfigService.updateStartupConfiguration(projectPath);
            x64Debug.targetPath = path.join(env.workspacePath, 'App', 'bin', 'Debug', 'net48', 'win-x64', 'App.exe');
            jest.useFakeTimers();
            DebugConfigService.startupProjectFileChanged(path.join(env.workspacePath, 'Other', 'Other.csproj'));
            process.env.PROCESSOR_ARCHITECTURE = 'ARM64';
            DebugConfigService.startupProjectFileChanged(projectPath);
            expect(jest.getTimerCount()).toBe(0);
        });
    });
});
