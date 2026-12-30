import { isExcluded, isExcludedProjectFile, isSystemPath } from '../../../core/constants';

describe('isSystemPath', () => {
    it('keeps the extension out of virtual and operating system folders', () => {
        for (const path of ['/proc/1/status', '/sys/kernel', '/dev/null', '/usr/lib/x.csproj', '/etc/passwd', '/boot/a']) {
            expect(isSystemPath(path)).toBe(true);
        }
    });

    it('allows the places people keep code: /tmp, /var/www, /opt, /root (dev containers), /home, /workspaces', () => {
        for (const path of ['/tmp/repo/App.sln', '/var/www/site/Web.csproj', '/opt/app/App.slnx', '/root/src/App.sln', '/home/me/App.sln', '/workspaces/app/App.sln']) {
            expect(isSystemPath(path)).toBe(false);
        }
    });

    it('keeps out of Windows and macOS system folders, on any drive and in any case', () => {
        for (const path of ['C:\\Windows\\System32\\x.dll', 'c:/windows/x', 'D:\\Program Files\\dotnet\\sdk', 'C:\\Program Files (x86)\\x',
            'C:\\ProgramData\\Microsoft', 'E:\\$Recycle.Bin\\x', 'C:\\System Volume Information', '/System/Library/x', '/Library/Frameworks/x']) {
            expect(isSystemPath(path)).toBe(true);
        }
    });

    it('allows the places people keep code on Windows', () => {
        for (const path of ['C:\\Users\\me\\source\\repos\\App\\App.sln', 'D:\\Projects\\App.slnx', 'C:\\dev\\Windows.Forms.Demo\\App.sln', 'C:\\src\\Program Files Tool\\App.sln']) {
            expect(isSystemPath(path)).toBe(false);
        }
    });
});

describe('isExcluded', () => {
    it('ignores tooling output and metadata below the folder it is given: bin, obj, node_modules, .git, .vs, .vscode', () => {
        for (const file of ['/r/App/bin/Debug/App.runtimeconfig.json', '/r/App/obj/Gen.cs', '/r/App/node_modules/a/App.csproj', '/r/App/.git/HEAD',
            '/r/App/.vs/x', '/r/App/.vscode/launch.json']) {
            expect(isExcluded(file, '/r')).toBe(true);
        }
    });

    // #229: the tree shows them (a project includes files from build, packages...; SDK projects include .log, .bak, .dll...)
    it('keeps files in build, packages, coverage, TestResults and .nuget, and build leftovers by extension', () => {
        for (const file of ['/r/packages/Lib/Lib.csproj', '/r/App/TestResults/x.trx', '/r/App/coverage/x.json', '/r/build/x.csproj', '/r/.nuget/x.txt',
            '/r/App/App.csproj.user', '/r/App/notes.log', '/r/App/App.pdb', '/r/App/lib/native.dll', '/r/App/x.tmp', '/r/App/x.bak']) {
            expect(isExcluded(file, '/r')).toBe(false);
        }
    });

    it('does not look at the folders above it: a repository under ~/build/, ~/coverage/ or ~/.nuget/ is watched', () => {
        expect(isExcluded('/home/u/build/repo/App/App.csproj', '/home/u/build/repo')).toBe(false);
        expect(isExcluded('/home/u/.nuget/repo/App/App.csproj', '/home/u/.nuget/repo')).toBe(false);
        expect(isExcluded('/home/u/repo/build/App.csproj', '/home/u/repo/build')).toBe(false);
        expect(isExcluded('/home/u/coverage/App/App.csproj')).toBe(false);
        expect(isExcluded('/home/u/obj/Shared/Shared.cs', '/home/u/repo')).toBe(false);
    });

    it('still ignores the swap files of editors', () => {
        expect(isExcluded('/r/App/.Program.cs.swp', '/r')).toBe(true);
        expect(isExcluded('/r/App/Program.cs~', '/r')).toBe(true);
    });
});


describe('isExcludedProjectFile (the window-wide watchers of solution, project and props files, #75)', () => {
    it('a new project or props file under build, packages, coverage, .nuget or TestResults counts (Nuke, monorepos)', () => {
        for (const file of ['/r/build/_build.csproj', '/r/build/Directory.Build.props', '/r/packages/Lib/Lib.csproj', '/r/packages/App/Properties/launchSettings.json',
            '/r/coverage/Tool/Tool.csproj', '/r/packages/MyLib.Tests/MyLib.Tests.csproj', '/r/.nuget/Tool/Tool.csproj', '/r/src/TestResults/T/T.csproj', '/r/build/Build.slnx']) {
            expect(isExcludedProjectFile(file, '/r')).toBe(false);
        }
    });

    it('still ignores tooling output and metadata below the root: bin, obj, node_modules, .git, .vs, .vscode', () => {
        for (const file of ['/r/App/bin/Debug/App.csproj', '/r/App/obj/Directory.Build.props', '/r/web/node_modules/edge-js/x.csproj', '/r/.git/x.sln',
            '/r/.vs/App/x.csproj', '/r/.vscode/x.csproj']) {
            expect(isExcludedProjectFile(file, '/r')).toBe(true);
        }
    });

    it('does not look above the root, and ignores leftovers by extension', () => {
        expect(isExcludedProjectFile('/home/u/obj/repo/App/App.csproj', '/home/u/obj/repo')).toBe(false);
        expect(isExcludedProjectFile('/home/u/bin/App/App.csproj')).toBe(false);
        expect(isExcludedProjectFile('/r/build/_build.csproj.user', '/r')).toBe(true);
    });
});
