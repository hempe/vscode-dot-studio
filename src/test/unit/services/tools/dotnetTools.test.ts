import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
    findToolManifests, globalToolsFromList, isToolRestored, localToolsFromManifests, parseToolSettingsCommands, toolCommandLine,
    findTool, installTool, uninstallTool, updateTool, ToolRunner, runProcess, restoreTools,
} from '../../../../services/tools/dotnetTools';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tools-'));
const write = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const manifest = (tools: Record<string, { version: string; commands: string[] }>, isRoot = true) => JSON.stringify({ version: 1, isRoot, tools });

describe('dotnet tools', () => {
    describe('the tool manifests', () => {
        it('finds .config/dotnet-tools.json and dotnet-tools.json from the folder upwards, up to the root one', () => {
            const root = tmp();
            write(path.join(root, '.config', 'dotnet-tools.json'), manifest({}, true));
            write(path.join(root, 'src', 'dotnet-tools.json'), manifest({}, false));
            fs.mkdirSync(path.join(root, 'src', 'App'), { recursive: true });
            expect(findToolManifests(path.join(root, 'src', 'App'))).toEqual([
                path.join(root, 'src', 'dotnet-tools.json'),
                path.join(root, '.config', 'dotnet-tools.json'),
            ]);
        });

        it('stops at a manifest marked isRoot', () => {
            const root = tmp();
            write(path.join(root, 'dotnet-tools.json'), manifest({}, true));
            write(path.join(root, 'src', '.config', 'dotnet-tools.json'), manifest({}, true));
            expect(findToolManifests(path.join(root, 'src'))).toEqual([path.join(root, 'src', '.config', 'dotnet-tools.json')]);
        });

        it('reads the tools of the manifests; the nearer manifest wins for a tool in both', () => {
            const root = tmp();
            const outer = path.join(root, 'dotnet-tools.json');
            const inner = path.join(root, 'src', 'dotnet-tools.json');
            write(outer, manifest({ 'dotnet-ef': { version: '8.0.0', commands: ['dotnet-ef'] }, CSharpier: { version: '1.0.0', commands: ['csharpier'] } }));
            // Comments and a byte order mark, as an editor may leave them
            write(inner, '﻿{ // tools\n "version": 1, "isRoot": false, "tools": { "dotnet-ef": { "version": "9.0.1", "commands": ["dotnet-ef"] } } }');
            expect(localToolsFromManifests([inner, outer])).toEqual([
                { id: 'dotnet-ef', version: '9.0.1', commands: ['dotnet-ef'], scope: 'local', manifest: inner },
                { id: 'CSharpier', version: '1.0.0', commands: ['csharpier'], scope: 'local', manifest: outer },
            ]);
        });

        it('skips a manifest it cannot read', () => {
            const root = tmp();
            write(path.join(root, 'dotnet-tools.json'), '{ not json');
            expect(localToolsFromManifests([path.join(root, 'dotnet-tools.json'), path.join(root, 'missing.json')])).toEqual([]);
        });
    });

    describe('the global tools', () => {
        it('reads the JSON of `dotnet tool list -g --format json` (SDK 9 and later)', () => {
            const json = '{"version":1,"data":[{"packageId":"dotnet-ef","version":"10.0.1","commands":["dotnet-ef"]}]}';
            expect(globalToolsFromList(json)).toEqual([{ id: 'dotnet-ef', version: '10.0.1', commands: ['dotnet-ef'], scope: 'global' }]);
        });

        it('reads the table of the .NET 8 SDK', () => {
            const table = [
                'Package Id                   Version      Commands',
                '------------------------------------------------------',
                'dotnet-ef                    8.0.0        dotnet-ef',
                'microsoft.dotnet-msidentity  2.0.5        msidentity-app-sync, dotnet-msidentity',
                '',
            ].join('\n');
            expect(globalToolsFromList(table)).toEqual([
                { id: 'dotnet-ef', version: '8.0.0', commands: ['dotnet-ef'], scope: 'global' },
                { id: 'microsoft.dotnet-msidentity', version: '2.0.5', commands: ['msidentity-app-sync', 'dotnet-msidentity'], scope: 'global' },
            ]);
        });

        it('reads nothing from an empty list or an error', () => {
            expect(globalToolsFromList('Package Id      Version      Commands\n-------------------------------------\n')).toEqual([]);
            expect(globalToolsFromList('')).toEqual([]);
        });
    });

    describe('restored or not', () => {
        it('is restored when the CLI tool cache has that version and its executable exists', () => {
            const home = tmp();
            const exe = path.join(home, 'pkgs', 'dotnet-ef', '8.0.0', 'tools', 'net8.0', 'any', 'dotnet-ef.dll');
            write(exe, '');
            write(path.join(home, '.dotnet', 'toolResolverCache', '1', 'dotnet-ef'), JSON.stringify([{ Version: '8.0.0', Name: 'dotnet-ef', PathToExecutable: exe }]));
            expect(isToolRestored('dotnet-ef', '8.0.0', { cliHome: home, packagesFolder: path.join(home, 'none') })).toBe(true);
            expect(isToolRestored('dotnet-ef', '9.0.0', { cliHome: home, packagesFolder: path.join(home, 'none') })).toBe(false);
            expect(isToolRestored('Dotnet-EF', '8.0.0', { cliHome: home, packagesFolder: path.join(home, 'none') })).toBe(true);
        });

        it('is restored when the package is in the NuGet packages folder', () => {
            const home = tmp();
            fs.mkdirSync(path.join(home, 'pkgs', 'csharpier', '1.0.0-beta'), { recursive: true });
            expect(isToolRestored('CSharpier', '1.0.0-Beta', { cliHome: home, packagesFolder: path.join(home, 'pkgs') })).toBe(true);
            expect(isToolRestored('csharpier', '1.0.1', { cliHome: home, packagesFolder: path.join(home, 'pkgs') })).toBe(false);
        });
    });

    it('reads the commands of a tool package from its DotnetToolSettings.xml', () => {
        const xml = `<?xml version="1.0" encoding="utf-8"?>
<DotNetCliTool Version="1">
  <Commands>
    <Command Name="dotnet-ef" EntryPoint="dotnet-ef.dll" Runner="dotnet" />
    <Command Name='ef2' EntryPoint="x.dll" Runner="dotnet"/>
  </Commands>
</DotNetCliTool>`;
        expect(parseToolSettingsCommands(xml)).toEqual(['dotnet-ef', 'ef2']);
    });

    it('writes how a command is run: dotnet before a local one, dotnet-x as dotnet x', () => {
        expect(toolCommandLine('local', 'dotnet-ef')).toBe('dotnet ef');
        expect(toolCommandLine('local', 'csharpier')).toBe('dotnet csharpier');
        expect(toolCommandLine('global', 'dotnet-ef')).toBe('dotnet ef');
        expect(toolCommandLine('global', 'csharpier')).toBe('csharpier');
    });

    describe('installing, updating and uninstalling', () => {
        const runner = (fails: string[] = []) => {
            const calls: string[] = [];
            const run: ToolRunner = async (args, cwd) => {
                const line = `${args.join(' ')} @ ${cwd}`;
                calls.push(line);
                return { code: fails.some(f => line.startsWith(f)) ? 1 : 0, output: '' };
            };
            return { calls, run };
        };

        it('creates the manifest in the repository folder when there is none, then installs from the solution folder', async () => {
            const repo = tmp();
            const sln = path.join(repo, 'src');
            fs.mkdirSync(sln);
            const { calls, run } = runner();
            await installTool('dotnet-ef', 'local', { cwd: sln, manifestDir: repo, run });
            expect(calls).toEqual([`new tool-manifest @ ${repo}`, `tool install dotnet-ef @ ${sln}`]);
        });

        it('installs a version into an existing manifest', async () => {
            const repo = tmp();
            write(path.join(repo, '.config', 'dotnet-tools.json'), manifest({}));
            const { calls, run } = runner();
            await installTool('dotnet-ef', 'local', { cwd: repo, manifestDir: repo, run, version: '8.0.1' });
            expect(calls).toEqual([`tool install dotnet-ef --version 8.0.1 @ ${repo}`]);
        });

        it('stops when the manifest cannot be created', async () => {
            const repo = tmp();
            const { calls, run } = runner(['new tool-manifest']);
            expect((await installTool('dotnet-ef', 'local', { cwd: repo, manifestDir: repo, run })).code).toBe(1);
            expect(calls).toEqual([`new tool-manifest @ ${repo}`]);
        });

        it('installs globally with --global', async () => {
            const { calls, run } = runner();
            await installTool('csharpier', 'global', { cwd: '/r', manifestDir: '/r', run });
            expect(calls).toEqual(['tool install csharpier --global @ /r']);
        });

        it('updates to the newest or to a newer version, and to an older one by uninstalling and installing it', async () => {
            const { calls, run } = runner();
            await updateTool('dotnet-ef', 'local', { cwd: '/r', run, from: '8.0.0' });
            await updateTool('dotnet-ef', 'global', { cwd: '/r', run, from: '8.0.0', version: '9.0.0' });
            await updateTool('dotnet-ef', 'local', { cwd: '/r', run, from: '9.0.0', version: '8.0.0' });
            expect(calls).toEqual([
                'tool update dotnet-ef @ /r',
                'tool update dotnet-ef --global --version 9.0.0 @ /r',
                'tool uninstall dotnet-ef @ /r',
                'tool install dotnet-ef --version 8.0.0 @ /r',
            ]);
        });

        it('puts the old version back when installing the older one fails (the manifest keeps the tool)', async () => {
            const { calls, run } = runner(['tool install dotnet-ef --version 8.0.0']);
            const result = await updateTool('dotnet-ef', 'local', { cwd: '/r', run, from: '9.0.0', version: '8.0.0' });
            expect(result.code).not.toBe(0);
            expect(calls).toEqual([
                'tool uninstall dotnet-ef @ /r',
                'tool install dotnet-ef --version 8.0.0 @ /r',
                'tool install dotnet-ef --version 9.0.0 @ /r',
            ]);
        });

        it('a failed uninstall before a downgrade stops there: nothing is installed', async () => {
            const { calls, run } = runner(['tool uninstall dotnet-ef']);
            const result = await updateTool('dotnet-ef', 'global', { cwd: '/r', run, from: '9.0.0', version: '8.0.0' });
            expect(result.code).not.toBe(0);
            expect(calls).toEqual(['tool uninstall dotnet-ef --global @ /r']);
        });

        it('restores the tools of the manifest', async () => {
            const { calls, run } = runner();
            await restoreTools('/r', run);
            expect(calls).toEqual(['tool restore @ /r']);
        });

        it('uninstalls from the manifest or globally', async () => {
            const { calls, run } = runner();
            await uninstallTool('dotnet-ef', 'local', { cwd: '/r', run });
            await uninstallTool('dotnet-ef', 'global', { cwd: '/r', run });
            expect(calls).toEqual(['tool uninstall dotnet-ef @ /r', 'tool uninstall dotnet-ef --global @ /r']);
        });
    });

    describe('findTool', () => {
        it('finds a tool in the manifest first (restored or not), else among the global ones', async () => {
            const repo = tmp();
            write(path.join(repo, 'dotnet-tools.json'), manifest({ 'dotnet-svcutil': { version: '8.0.0', commands: ['dotnet-svcutil'] } }));
            const run: ToolRunner = async () => ({ code: 0, output: '{"version":1,"data":[{"packageId":"dotnet-ef","version":"10.0.1","commands":["dotnet-ef"]}]}' });
            const restored = { cliHome: repo, packagesFolder: path.join(repo, 'none') };
            expect(await findTool('Dotnet-Svcutil', repo, { run, restored })).toMatchObject({ scope: 'local', version: '8.0.0', restored: false });
            expect(await findTool('dotnet-ef', repo, { run, restored })).toMatchObject({ scope: 'global', version: '10.0.1', restored: true });
            expect(await findTool('csharpier', repo, { run, restored })).toBeUndefined();
        });
    });

    describe('runProcess', () => {
        const node = process.execPath;

        it('collects stdout and stderr, with the exit code and the extra environment', async () => {
            const result = await runProcess(node, ['-e', 'process.stdout.write(process.env.X_TOOL); process.stderr.write("!"); process.exit(3)'], os.tmpdir(), { X_TOOL: 'out' });
            expect(result).toEqual({ code: 3, output: 'out!' });
        });

        it('a program that is not there never rejects: code 1 and the error as output', async () => {
            const result = await runProcess(path.join(os.tmpdir(), 'no-such-program-xyz'), [], os.tmpdir());
            expect(result.code).not.toBe(0);
            expect(result.output).toMatch(/ENOENT/);
        });

        it('stops the process when the signal aborts (Cancel while a feed does not answer) and says it was cancelled', async () => {
            const controller = new AbortController();
            const started = Date.now();
            const running = runProcess(node, ['-e', 'setTimeout(() => {}, 30000)'], os.tmpdir(), {}, controller.signal);
            controller.abort();
            const result = await running;
            expect(result.cancelled).toBe(true);
            expect(result.code).not.toBe(0);
            expect(Date.now() - started).toBeLessThan(10000);
        });

        it('a process stopped at its time limit failed, also when it exits with 0 (dotnet cancels cleanly on SIGTERM), and says so', async () => {
            const script = 'process.on("SIGTERM", () => process.exit(0)); setTimeout(() => {}, 30000);';
            const result = await runProcess(node, ['-e', script], os.tmpdir(), {}, undefined, 500);
            expect(result.code).not.toBe(0);
            expect(result.cancelled).toBeUndefined();
            expect(result.output).toContain('did not finish in time and was stopped');
        });

        // #219: on Windows the kill ends every process at once and it exits with an error, as a process without a SIGTERM handler does here
        it('a process stopped at its time limit that dies of the kill says it was stopped', async () => {
            const result = await runProcess(node, ['-e', 'setTimeout(() => {}, 30000)'], os.tmpdir(), {}, undefined, 500);
            expect(result.code).not.toBe(0);
            expect(result.output).toContain('did not finish in time and was stopped');
        });

        it('an update passes the signal to the command that reaches the feed', async () => {
            const signals: (AbortSignal | undefined)[] = [];
            const run: ToolRunner = async (_args, _cwd, signal) => { signals.push(signal); return { code: 0, output: '' }; };
            const controller = new AbortController();
            await updateTool('dotnet-ef', 'global', { cwd: '/r', from: '8.0.0', version: '9.0.0', run, signal: controller.signal });
            expect(signals).toEqual([controller.signal]);
        });
    });
});
