import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { FileStamp } from '../../../../../services/build/upToDate/projectInputs';
import { dotnetBuildOf, recordStamp, scanBuild, sdkStamp, Stamp, verdict } from '../../../../../services/build/upToDate/upToDateCheck';

let root: string;
const write = (relative: string, text = '') => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
};
/** Sets a file's time (seconds since 1970): the tests never depend on the clock's resolution */
const touch = (file: string, seconds: number) => fs.utimesSync(file, seconds, seconds);
const sdk: FileStamp = { path: '/dotnet/sdk:10.0.100', size: 1, mtimeMs: 0 };
const scan = (target: string, projects?: string[]) => scanBuild(target, projects, Promise.resolve(sdk));

const BUILD_START = 2_000_000_000_000;
let app: string;
let lib: string;

/** App references Lib; every file is older than the build, as after a build */
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'futd-check-'));
    lib = write('Lib/Lib.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
    app = write('App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="../Lib/Lib.csproj" /></ItemGroup></Project>');
    for (const file of [lib, app, write('Lib/Class1.cs', 'class C {}'), write('App/Program.cs', 'return;'), write('App/obj/project.assets.json', '{}'),
        write('App/bin/Debug/net8.0/App.dll', 'app'), write('Lib/bin/Debug/net8.0/Lib.dll', 'lib')]) {
        touch(file, BUILD_START / 1000 - 100);
    }
});
afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

/** A build that started at BUILD_START and succeeded */
const built = async (target = app, projects?: string[]): Promise<Stamp> => {
    const stamp = await recordStamp(await scan(target, projects), BUILD_START, BUILD_START);
    expect(stamp).toBeDefined();
    return stamp as Stamp;
};

describe('verdict', () => {
    test('no build recorded: not up to date', async () => {
        expect(verdict(undefined, await scan(app))).toEqual({ upToDate: false, lines: ['No successful build with these settings is known yet'] });
    });

    test('nothing changed: every project is up to date', async () => {
        const stamp = await built();
        expect(verdict(stamp, await scan(app))).toEqual({ upToDate: true, lines: ['App is up to date', 'Lib is up to date'] });
    });

    test('a changed file of a referenced project names the project and the file', async () => {
        const stamp = await built();
        touch(path.join(root, 'Lib/Class1.cs'), BUILD_START / 1000 + 5);
        expect(verdict(stamp, await scan(app))).toEqual({ upToDate: false, lines: ['App is up to date', 'Lib is not up to date: Class1.cs changed'] });
    });

    test('a file added, a file removed, a file changed with an older time', async () => {
        const stamp = await built();
        touch(write('App/New.cs'), BUILD_START / 1000 + 1);
        expect(verdict(stamp, await scan(app)).lines[0]).toBe('App is not up to date: New.cs changed');
        fs.rmSync(path.join(root, 'App/New.cs'));
        fs.rmSync(path.join(root, 'App/Program.cs'));
        expect(verdict(stamp, await scan(app)).lines[0]).toBe('App is not up to date: files were added, removed or renamed');
        write('App/Program.cs', 'return 1;');
        touch(path.join(root, 'App/Program.cs'), BUILD_START / 1000 - 50);
        expect(verdict(stamp, await scan(app)).lines[0]).toBe('App is not up to date: a file changed (an older time than the last build)');
    });

    test('a file saved while the build ran: the next build runs (the inputs were read before it started)', async () => {
        const before = await scan(app);
        touch(path.join(root, 'App/Program.cs'), BUILD_START / 1000 + 3);
        const stamp = await recordStamp(before, BUILD_START, BUILD_START);
        expect(verdict(stamp, await scan(app))).toMatchObject({ upToDate: false });
    });

    test('a new Directory.Build.props above, a restore that changed the packages', async () => {
        const stamp = await built();
        touch(write('Directory.Build.props', '<Project />'), BUILD_START / 1000 + 1);
        expect(verdict(stamp, await scan(app)).lines).toEqual(['App is not up to date: ' + path.join(root, 'Directory.Build.props') + ' changed', 'Lib is not up to date: ' + path.join(root, 'Directory.Build.props') + ' changed']);
        fs.rmSync(path.join(root, 'Directory.Build.props'));
        touch(write('App/obj/project.assets.json', '{"v":2}'), BUILD_START / 1000 + 1);
        expect(verdict(stamp, await scan(app)).lines[0]).toBe(`App is not up to date: ${path.join('obj', 'project.assets.json')} changed`);
    });

    test('the restore the build ran itself (it wrote obj/project.assets.json and a nuget.g.props): the next build is up to date', async () => {
        const before = await scan(app);
        // dotnet build restores first: on Windows CI the restore of the command line before was not a no-op for the build (run 52580225804)
        touch(write('App/obj/project.assets.json', '{"v":2}'), BUILD_START / 1000 + 2);
        touch(write('App/obj/App.csproj.nuget.g.props', '<Project />'), BUILD_START / 1000 + 2);
        const stamp = await recordStamp(before, BUILD_START, BUILD_START + 5000);
        expect(verdict(stamp, await scan(app))).toEqual({ upToDate: true, lines: ['App is up to date', 'Lib is up to date'] });
        // A restore after the build still counts
        touch(write('App/obj/project.assets.json', '{"v":3}'), BUILD_START / 1000 + 9);
        expect(verdict(stamp, await scan(app)).lines[0]).toBe(`App is not up to date: ${path.join('obj', 'project.assets.json')} changed`);
    });

    test('an output deleted (dotnet clean) or written by another build; a log the app writes into bin does not count', async () => {
        const stamp = await built();
        write('App/bin/Debug/net8.0/logs.txt', 'started');
        expect(verdict(stamp, await scan(app)).upToDate).toBe(true);
        fs.rmSync(path.join(root, 'Lib/bin/Debug/net8.0/Lib.dll'));
        expect(verdict(stamp, await scan(app)).lines).toEqual(['App is up to date', 'Lib is not up to date: its output in bin changed']);
    });

    test('a project the last build did not build (a reference added), another SDK installed', async () => {
        const stamp = await recordStamp(await scan(lib), BUILD_START, BUILD_START) as Stamp;
        expect(verdict(stamp, await scan(app)).lines).toEqual(['App is not up to date: it was not part of the last build', 'Lib is up to date']);
        const other = await scanBuild(lib, undefined, Promise.resolve({ ...sdk, path: '/dotnet/sdk:10.0.100,11.0.100', size: 2 }));
        expect(verdict(stamp, other).lines[0]).toBe('The installed .NET SDKs changed');
    });

    test('a project the check cannot follow is built, and its build records nothing', async () => {
        write('App/App.csproj', '<Project Sdk="Microsoft.NET.Sdk"><Import Project="$(RepoRoot)x.props" /></Project>');
        const now = await scan(app);
        expect(verdict(undefined, now)).toEqual({ upToDate: false, lines: ['No successful build with these settings is known yet', 'App cannot be checked: App.csproj imports $(RepoRoot)x.props'] });
        expect(await recordStamp(now, BUILD_START, BUILD_START)).toBeUndefined();
    });

    test('a solution: its projects and the solution file; a solution filter or another solution cannot be checked', async () => {
        const solution = write('All.sln', 'Microsoft Visual Studio Solution File');
        touch(solution, BUILD_START / 1000 - 100);
        const stamp = await built(solution, [app, lib]);
        expect(verdict(stamp, await scan(solution, [app, lib])).upToDate).toBe(true);
        touch(solution, BUILD_START / 1000 + 1);
        expect(verdict(stamp, await scan(solution, [app, lib])).lines[0]).toBe('All.sln changed');
        expect(verdict(stamp, await scan(path.join(root, 'All.slnf'), [app]))).toEqual({ upToDate: false, lines: ['The build cannot be checked: a solution filter (unloaded projects) is built'] });
        expect(verdict(stamp, await scan(solution))).toEqual({ upToDate: false, lines: ['The build cannot be checked: the projects of All.sln are not known'] });
    });
});

describe('dotnetBuildOf', () => {
    const args = ['build', 'src/App/App.csproj', '--configuration', 'Debug'];
    test('a dotnet build: the target against the folder, the key from folder, arguments and environment', () => {
        const build = dotnetBuildOf('dotnet', args, { env: { MSBUILDTERMINALLOGGER: 'off' } }, '/repo');
        expect(build?.target).toBe(path.resolve('/repo', 'src/App/App.csproj'));
        expect(build?.key).toBe(JSON.stringify({ cwd: path.resolve('/repo'), args, env: { MSBUILDTERMINALLOGGER: 'off' } }));
        // VS Code gives a task of tasks.json without a folder `${workspaceFolder}`; no environment and an empty one are the same
        expect(dotnetBuildOf('dotnet', args, { cwd: '${workspaceFolder}', env: {} }, '/repo')?.key).toBe(dotnetBuildOf('dotnet', args, undefined, '/repo')?.key);
        expect(dotnetBuildOf('dotnet', ['build', '${workspaceFolder}/src/App/App.csproj'], undefined, '/repo')?.target).toBe(path.resolve('/repo/src/App/App.csproj'));
        expect(dotnetBuildOf('dotnet', args, { cwd: '/other' }, '/repo')?.key).not.toBe(build?.key);
        expect(dotnetBuildOf('dotnet', [...args.slice(0, 2), '--configuration', 'Release'], undefined, '/repo')?.key).not.toBe(dotnetBuildOf('dotnet', args, undefined, '/repo')?.key);
    });

    test('anything else: another command, a rebuild, a clean, variables, no target', () => {
        expect(dotnetBuildOf('dotnet.exe', args, undefined, '/repo')).toBeUndefined();
        expect(dotnetBuildOf('dotnet', [...args, '--no-incremental'], undefined, '/repo')).toBeUndefined();
        expect(dotnetBuildOf('dotnet', ['clean', 'App.csproj'], undefined, '/repo')).toBeUndefined();
        expect(dotnetBuildOf('dotnet', ['build', '${input:project}'], undefined, '/repo')).toBeUndefined();
        expect(dotnetBuildOf('dotnet', ['build', '${workspaceFolder}/App.csproj'], undefined, undefined)).toBeUndefined();
        expect(dotnetBuildOf('dotnet', ['build', '--configuration', 'Debug'], undefined, '/repo')).toBeUndefined();
        expect(dotnetBuildOf('dotnet', args, undefined, undefined)).toBeUndefined();
    });
});

describe('sdkStamp', () => {
    test('the SDK folders beside the dotnet on PATH', async () => {
        write('dotnet/dotnet');
        fs.mkdirSync(path.join(root, 'dotnet/sdk/10.0.100'), { recursive: true });
        fs.mkdirSync(path.join(root, 'dotnet/sdk/8.0.400'), { recursive: true });
        const stamp = await sdkStamp([path.join(root, 'empty'), path.join(root, 'dotnet')].join(path.delimiter), 'linux');
        expect(stamp.path).toBe(`${path.join(fs.realpathSync.native(root), 'dotnet', 'sdk')}:10.0.100,8.0.400`);
        expect((await sdkStamp(path.join(root, 'empty'), 'linux')).size).toBe(-1);
    });
});
