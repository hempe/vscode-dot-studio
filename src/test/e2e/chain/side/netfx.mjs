// Side tour S-netfx: SDK-style .NET Framework projects (docs/run-and-debug.md ".NET Framework projects", docs/tests.md ".NET Framework test
// projects"), on src/__fixtures__/net-framework (Legacy.App: net48 console app with Newtonsoft.Json; Multi.Lib: net48;netN.0) as the
// .slnx (the .sln deleted in the copy). Each step is a detour: it writes what it needs and the workspace is the fixture again after it.
// - check-net-framework.mjs (.1 on the .slnx, .8 on the .sln, last: it leaves the .sln open): the tree, Build, Select Framework, the NuGet
//   manager installing and removing a package of a local feed. No Mono needed: Microsoft.NETFramework.ReferenceAssemblies builds net48
// - check-net-framework-clr.mjs: outside Windows Set as Startup Project writes a Startup of the type mono (.2, Linux and macOS); on Windows
//   with Microsoft's VS Code F5 with the `clr` debugger (#134: Any CPU, x64, native packages, Prefer32Bit, x86) (.3, Windows only)
// - check-net-framework-mono.mjs: F5 and Ctrl+F5 under Mono with Mono Debug, net48;netN.0 written into the open project, Select
//   Framework > net48 (.4, Linux only, needs mono)
// - check-net472-tests.mjs: two net472 test projects (xUnit v2 on VSTest, xUnit v3 on Microsoft.Testing.Platform) in Fx/, added to the
//   solution: discovered, run, Debug Test (Windows: the clr debugger stops; elsewhere refused) and the Mono runner copy (.5 Windows, .6 Linux
//   and macOS with mono). The "without Mono" half of the old check has no step: the chain cannot start VS Code without the installed mono
// - check-multi-target-tests.mjs: an xUnit v2 project on net8.0;net9.0;net472 in Multi/ (.7, needs the .NET 8 runtime)
// Launch: Windows with Microsoft's C# extension only (the clr debugger is in it), Linux with Mono Debug (ms-vscode.mono-debug installed
// where launch() finds it; CI: ci-install-csharp.mjs mono-debug), macOS the C# extension. A HOME of its own (`ownHome`).
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { json, recorded, runIn, tfm } from '../steps-lib.mjs';
import { brief, hasResult, testing, writeFiles } from '../helpers/p7.mjs';
import {
    breakpointHere, continueUntilGone, cursorLine, endDebugging, focusFile, hasMono, jsonFile, messages, pausedAt, startupLegacyApp, startupOf, windows,
} from '../helpers/p7-netfx.mjs';

const FIXTURE = fileURLToPath(new URL('../../../../__fixtures__/net-framework/', import.meta.url));
const appMajor = () => tfm().replace(/^net(\d+)\..*$/, '$1');

/** Restores the solution in the workspace with the run's HOME (as the old checks did before VS Code started) */
async function restore(ctx, solution) {
    const out = await runIn(ctx, 'dotnet', ['restore', solution, '--disable-build-servers'], { seconds: 300 });
    if (out.code !== 0) ctx.note(`dotnet restore ${solution}: ${out.out.slice(-600)}`);
}
/** Adds projects to NetFramework.slnx (from outside, as another editor would) */
function addToSlnx(ctx, paths) {
    const slnx = ctx.at('NetFramework.slnx');
    writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('</Solution>', `${paths.map(p => `  <Project Path="${p}" />\n`).join('')}</Solution>`));
}

/**
 * check-net-framework.mjs's four parts on the open solution (`format`: slnx or sln): the tree, Build, Select Framework, the NuGet
 * manager on Legacy.App with Fx.Pkg from a local feed the step starts
 */
async function netFramework(ctx, format) {
    const { win, L } = ctx;
    const solution = `NetFramework.${format}`;
    const cpm = await import('../../cpm-lib.mjs');
    // One local package for the manager (nuget.org stays a source: Newtonsoft.Json and the reference assemblies come from it)
    const feedDir = mkdtempSync(join(L.tempRoot, 'shinobi-pw-feed-'));
    const pkg = join(feedDir, 'src');
    mkdirSync(join(feedDir, 'packages'), { recursive: true });
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>Fx.Pkg</PackageId><Version>1.0.0</Version><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>');
    writeFileSync(join(pkg, 'C.cs'), 'public class C {}');
    const packed = await runIn(ctx, 'dotnet', ['pack', pkg, '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', '-o', join(feedDir, 'packages')], { seconds: 240 });
    if (packed.code !== 0) throw new Error(`dotnet pack Fx.Pkg: ${packed.out.slice(-600)}`);
    const feed = await L.startFeed(join(feedDir, 'packages'));
    try {
        writeFiles(ctx, { 'nuget.config': `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n` });
        await restore(ctx, solution);
        const tree = await ctx.tree();

        // the tree
        await L.expandPath(win, tree, ['NetFramework', 'Legacy.App']);
        ctx.record('program-cs', await ctx.waitFor(async () => await L.rowByName(tree, 'Program.cs').count() > 0, 30));
        await L.expandPath(win, tree, ['Dependencies', 'Packages']);
        const newtonsoft = L.rowByName(tree, 'Newtonsoft.Json*');
        await newtonsoft.waitFor({ timeout: 30000 }).catch(() => {});
        const label = (await newtonsoft.textContent({ timeout: 2000 }).catch(() => '') ?? '').replace(/\s+/g, ' ').trim();
        ctx.record('newtonsoft', /Newtonsoft\.Json.*13\.0\.3/.test(label), label);
        await L.expandPath(win, tree, ['Multi.Lib']);
        ctx.record('greeter-cs', await ctx.waitFor(async () => await L.rowByName(tree, 'Greeter.cs').count() > 0, 30));

        // Build
        const outputs = ['Legacy.App/bin/Debug/net48/Legacy.App.exe', 'Multi.Lib/bin/Debug/net48/Multi.Lib.dll', `Multi.Lib/bin/Debug/${tfm()}/Multi.Lib.dll`];
        for (const output of outputs) rmSync(ctx.at(output), { force: true });
        await L.contextMenu(win, tree, 'NetFramework', ['Build']);
        const built = await ctx.waitFor(() => outputs.every(file => existsSync(ctx.at(file))), 240, 1000);
        ctx.record('build-writes', built, `${json(outputs.filter(file => !existsSync(ctx.at(file))))} missing; ${(await L.terminalText(win)).slice(-800)}`);
        let terminal = '';
        ctx.record('build-no-error', await ctx.waitFor(async () => { terminal = await L.terminalText(win); return /Build succeeded|0 Error/.test(terminal); }, 20), terminal.slice(-800));

        // Select Framework (the frameworks come once the projects are loaded: asked again until both are there)
        let items = [];
        const both = () => items.some(item => /\bnet48\b/.test(item)) && items.some(item => new RegExp(String.raw`\b${tfm().replace('.', '\\.')}\b`).test(item));
        await ctx.waitFor(async () => {
            await L.runCommand(win, 'Select Framework');
            items = await L.quickItems(win);
            await win.keyboard.press('Escape');
            return both();
        }, 60, 1000);
        ctx.record('select-framework', both(), json(items));

        // the NuGet manager on Legacy.App
        const project = ctx.at('Legacy.App/Legacy.App.csproj');
        await L.contextMenu(win, await ctx.tree(), 'Legacy.App', ['Manage NuGet Packages...']);
        const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        ctx.record('manager-opens', !!manager);
        if (!manager) return;
        await cpm.search(win, manager, 'Fx.Pkg');
        await cpm.selectPackage(win, manager, 'Fx.Pkg');
        await cpm.button(manager, 'Install').click();
        const installed = await L.waitForToast(win, /Successfully installed Fx\.Pkg|Failed to install|with errors/, 120);
        ctx.record('installed', !!installed && /Successfully installed Fx\.Pkg/.test(await installed.innerText({ timeout: 2000 }).catch(() => '')), json(await win.locator('.notification-toast').allInnerTexts()));
        const reference = await ctx.file('Legacy.App/Legacy.App.csproj', /<PackageReference Include="Fx\.Pkg"/, 30);
        ctx.record('package-reference', reference.ok, reference.text);
        await L.clearToasts(win);
        await cpm.openTab(win, manager, 'Installed');
        await cpm.selectPackage(win, manager, 'Fx.Pkg');
        await cpm.button(manager, 'Uninstall').click();
        const ask = await L.modal(win, 3);
        if (ask) await ask.press('Uninstall').catch(() => ask.press('Remove'));
        const removed = await L.waitForToast(win, /Successfully uninstalled Fx\.Pkg|Failed to uninstall/, 120);
        ctx.record('uninstalled', !!removed && /Successfully uninstalled/.test(await removed.innerText({ timeout: 2000 }).catch(() => '')), json(await win.locator('.notification-toast').allInnerTexts()));
        const gone = await ctx.file('Legacy.App/Legacy.App.csproj', text => !/Fx\.Pkg/.test(text) && /Newtonsoft\.Json/.test(text), 30);
        ctx.record('reference-gone', gone.ok, readFileSync(project, 'utf8'));
        const managerText = await cpm.text(manager);
        ctx.record('manager-no-error', !/Search failed|error/i.test(managerText), managerText.slice(0, 400));
        await cpm.closeEditors(win);
    } finally {
        feed.close();
        rmSync(feedDir, { recursive: true, force: true });
    }
}
const NET_FRAMEWORK = ['program-cs', 'newtonsoft', 'greeter-cs', 'build-writes', 'build-no-error', 'select-framework', 'manager-opens', 'installed', 'package-reference', 'uninstalled', 'reference-gone', 'manager-no-error'];

// check-net-framework-clr.mjs: Legacy.App writes IntPtr.Size to size.txt (after Native.Open()) and has a breakpoint on the next line
const CLR_PROGRAM = sizeFile => `using System;
using System.IO;

class Program
{
    static void Main()
    {
        Native.Open();
        File.WriteAllText(@"${sizeFile}", IntPtr.Size.ToString());
        Console.WriteLine("SIZE " + IntPtr.Size);
    }
}
`;
const CLR_LINE = CLR_PROGRAM('x').split('\n').findIndex(line => line.includes('Console.WriteLine')) + 1;
const NATIVE_NONE = 'static class Native { public static void Open() { } }\n';
const NATIVE_SQLITE = `static class Native
{
    public static void Open()
    {
        using (var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:")) { connection.Open(); }
    }
}
`;
const SQLITE_PACKAGES = '\n    <PackageReference Include="Microsoft.Data.Sqlite" Version="9.0.0" />\n    <PackageReference Include="NETStandard.Library" Version="2.0.3" />';
const CLR_PROJECT = (properties, packages = '') => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net48</TargetFramework>
    <LangVersion>latest</LangVersion>${properties}
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />${packages}
  </ItemGroup>
</Project>
`;
/** Legacy.App as check-net-framework-clr.mjs writes it, restored, set as the startup project */
async function clrSetup(ctx) {
    writeFiles(ctx, {
        'Legacy.App/Program.cs': CLR_PROGRAM(ctx.at('size.txt')),
        'Legacy.App/Native.cs': NATIVE_NONE,
        'Legacy.App/Legacy.App.csproj': CLR_PROJECT(''),
    });
    await restore(ctx, 'NetFramework.slnx');
    ctx.record('startup-written', await startupLegacyApp(ctx), json(startupOf(ctx)));
}

// check-net-framework-mono.mjs: Legacy.App writes started.json (the runtime, a debugger, its arguments and MARKER) and ends
const MONO_PROGRAM = started => `using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using Newtonsoft.Json;

class Program
{
    static void Main(string[] args)
    {
        var info = new
        {
            framework = RuntimeInformation.FrameworkDescription,
            mono = Type.GetType("Mono.Runtime") != null,
            debuggerAttached = Debugger.IsAttached,
            args,
            marker = Environment.GetEnvironmentVariable("MARKER"),
        };
        File.WriteAllText(@"${started}", JsonConvert.SerializeObject(info));
        Console.WriteLine("LEGACY-STARTED");
    }
}
`;

// check-net472-tests.mjs: two net472 test projects that build anywhere
const FX2 = `using Xunit;

namespace Fx.XUnit2
{
    public class CalculatorTests
    {
        [Fact]
        public void Fx2Adds()
        {
            var sum = 2 + 3;
            Assert.Equal(5, sum);
        }

        [Fact]
        public void Fx2Subtracts() => Assert.Equal(1, 3 - 2);

        [Fact]
        public void Fx2FailsOnPurpose() => Assert.Equal(4, 2 + 3);

        [Theory]
        [InlineData(1)]
        [InlineData(2)]
        public void Fx2Theory(int value) => Assert.True(value > 0);
    }
}
`;
const FX3 = `using Xunit;

namespace Fx.XUnit3
{
    public class CalculatorTests
    {
        [Fact]
        public void Fx3Adds()
        {
            var sum = 2 + 3;
            Assert.Equal(5, sum);
        }

        [Fact]
        public void Fx3Multiplies() => Assert.Equal(6, 2 * 3);

        [Fact]
        public void Fx3FailsOnPurpose() => Assert.Equal(4, 2 + 3);
    }
}
`;
const FX_LINE = FX2.split('\n').findIndex(line => line.includes('Assert.Equal(5, sum)')) + 1;
const REFERENCE_ASSEMBLIES = '    <PackageReference Include="Microsoft.NETFramework.ReferenceAssemblies" Version="1.0.3" PrivateAssets="all" />\n';
const FX_FILES = {
    'Fx/Fx.XUnit2/Fx.XUnit2.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n    <LangVersion>latest</LangVersion>\n    <IsPackable>false</IsPackable>\n  </PropertyGroup>\n  <ItemGroup>\n'
        + REFERENCE_ASSEMBLIES
        + '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />\n    <PackageReference Include="xunit" Version="2.9.3" />\n    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />\n  </ItemGroup>\n</Project>\n',
    'Fx/Fx.XUnit2/CalculatorTests.cs': FX2,
    'Fx/Fx.XUnit3/Fx.XUnit3.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n    <OutputType>Exe</OutputType>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n  <ItemGroup>\n'
        + REFERENCE_ASSEMBLIES
        + '    <PackageReference Include="xunit.v3" Version="3.2.2" />\n  </ItemGroup>\n</Project>\n',
    'Fx/Fx.XUnit3/CalculatorTests.cs': FX3,
};
const FX_TESTS = ['Fx2Adds', 'Fx2Subtracts', 'Fx2FailsOnPurpose', 'Fx2Theory', 'Fx3Adds', 'Fx3Multiplies', 'Fx3FailsOnPurpose'];

/** The Testing view's rows by name without a run's duration (a virtual list: collected while opening and walking down) */
async function walkNames(ctx) {
    const { win } = ctx;
    const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');
    const read = () => rows.evaluateAll(l => l.map(e => ({
        text: e.innerText.replace(/\s+/g, ' ').trim(),
        state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|skipped|unset)-icon/)?.[1] ?? '',
    })));
    await (await testing(ctx)).show();
    const seen = new Map();
    await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
    await win.keyboard.press('Home');
    for (let i = 0; i < 30; i++) {
        await win.keyboard.press('ArrowRight');
        await win.waitForTimeout(120); // the pause of the walk: a busy machine draws the opened row's children late
        await win.keyboard.press('ArrowDown');
        await win.waitForTimeout(40);
        for (const row of await read()) seen.set(row.text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, ''), row);
    }
    return seen;
}
const outputText = async ctx => (await ctx.win.locator('.xterm-rows').allInnerTexts().catch(() => [])).join('\n').replace(/\s+/g, ' ');

/** check-net472-tests.mjs where the tests can run (Windows: .NET Framework; Linux and macOS: Mono): discovery, Run All, Debug Test */
async function net472(ctx) {
    const { win } = ctx;
    const started = Date.now();
    writeFiles(ctx, FX_FILES);
    addToSlnx(ctx, ['Fx/Fx.XUnit2/Fx.XUnit2.csproj', 'Fx/Fx.XUnit3/Fx.XUnit3.csproj']);
    await restore(ctx, 'NetFramework.slnx');
    const t = await testing(ctx);
    await t.show();
    await ctx.waitFor(async () => (await t.rowTexts()).some(text => text.includes('Fx.XUnit')), 60);
    await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
    let seen = new Map();
    await ctx.waitFor(async () => { seen = await walkNames(ctx); return FX_TESTS.every(name => seen.has(name)); }, 300, 1000);
    ctx.record('discovered', FX_TESTS.every(name => seen.has(name)), json([...seen.keys()]));

    await win.getByRole('button', { name: /^Run Tests$|Run All Tests/i }).first().click();
    await ctx.waitFor(async () => { seen = await walkNames(ctx); return ['Fx2Adds', 'Fx3Adds', 'Fx2FailsOnPurpose', 'Fx3FailsOnPurpose'].every(name => ['passed', 'failed', 'error'].includes(seen.get(name)?.state)); }, 300, 1000);
    for (const name of ['Fx2Adds', 'Fx2Subtracts', 'Fx3Adds', 'Fx3Multiplies']) ctx.record('passed', seen.get(name)?.state === 'passed', `${name}: ${json(seen.get(name))}`);
    for (const name of ['Fx2FailsOnPurpose', 'Fx3FailsOnPurpose']) ctx.record('failed', seen.get(name)?.state === 'failed', `${name}: ${json(seen.get(name))}`);

    if (!windows) {
        // the runner copy in the extension's global storage of the run's profile (this extension's ID: publisher.name)
        const storage = join(ctx.ws.work, 'profile/User/globalStorage/shinobi.dotnet-studio');
        const copy = join(storage, 'vstest-mono-18.0.1');
        ctx.record('runner-copy', existsSync(join(copy, 'vstest.console.exe')), existsSync(storage) ? json(readdirSync(storage)) : `no ${storage}`);
        ctx.record('testhost-link', lstatSync(join(copy, 'TestHostNetFramework'), { throwIfNoEntry: false })?.isSymbolicLink() === true
            && existsSync(join(copy, 'TestHostNetFramework', 'vstest.console.exe')));
        ctx.record('no-other-user', existsSync(copy) && (statSync(copy).mode & 0o022) === 0, existsSync(copy) ? (statSync(copy).mode & 0o777).toString(8) : 'missing');
        ctx.record('no-half-copy', existsSync(storage) && readdirSync(storage).filter(name => /^(vstest-mono|download-)/.test(name)).join() === 'vstest-mono-18.0.1', existsSync(storage) ? json(readdirSync(storage)) : '');
        const shared = join(ctx.L.tempRoot, `shinobi-dotnet-${userInfo().username}`);
        ctx.record('no-shared-copy', !existsSync(shared) || !readdirSync(shared).some(name => name.startsWith('vstest-mono') && statSync(join(shared, name)).mtimeMs >= started), existsSync(shared) ? json(readdirSync(shared)) : '');
    }

    // Debug Test on Fx2Adds (VSTest) and Fx3Adds (Microsoft.Testing.Platform) with a breakpoint in each
    for (const [file, name] of [['Fx/Fx.XUnit2/CalculatorTests.cs', 'Fx2Adds'], ['Fx/Fx.XUnit3/CalculatorTests.cs', 'Fx3Adds']]) {
        await focusFile(ctx, file, FX_LINE);
        ctx.record('breakpoint-set', await breakpointHere(ctx), name);
        await walkNames(ctx);
        const row = win.locator('.part.sidebar .pane-body .monaco-list-row').filter({ hasText: new RegExp(`^${name}`) }).first();
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await row.click({ button: 'right' });
        await ctx.L.pickMenu(win, ['Debug Test']);
        if (windows) {
            const stopped = await ctx.waitFor(() => pausedAt(ctx), 240);
            const line = await cursorLine(ctx);
            ctx.record('debugger-stops', stopped && line === FX_LINE, `${name}: stopped ${stopped}, line ${line}; ${(await outputText(ctx)).slice(-1500)}`);
            await continueUntilGone(ctx, 30);
            let after = new Map();
            await ctx.waitFor(async () => { after = await walkNames(ctx); return hasResult(after.get(name)); }, 60, 1000);
            ctx.record('passed-after-continue', after.get(name)?.state === 'passed', `${name}: ${json(after.get(name))}`);
        } else {
            // the Test Results panel (the chain's settings never open it by themselves); the editor focused first: with the Testing
            // view's filter focused, the palette's text went into the filter (Microsoft's VS Code 1.151), which then hid every row
            await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
            await ctx.L.runCommand(win, 'Test Results: Focus on Test Results View');
            const refused = await ctx.waitFor(async () => /not supported outside Windows/.test(await outputText(ctx)), 120);
            ctx.record('refused', refused, (await outputText(ctx)).slice(-1500));
            ctx.record('no-session', !await win.locator('.debug-toolbar').isVisible().catch(() => false), name);
        }
        await endDebugging(ctx);
    }
}

// check-multi-target-tests.mjs: an xUnit v2 project on net8.0;net9.0;net472
const MULTI_TESTS = `using Xunit;

namespace Multi.Tests
{
    public class CalculatorTests
    {
        [Fact]
        public void Adds()
        {
            var sum = 2 + 3;
            Assert.Equal(5, sum);
        }

        [Fact]
        public void Subtracts() => Assert.Equal(1, 3 - 2);

        [Theory]
        [InlineData(1)]
        [InlineData(2)]
        public void Positive(int value) => Assert.True(value > 0);
    }
}
`;
const MULTI_LINE = MULTI_TESTS.split('\n').findIndex(line => line.includes('Assert.Equal(5, sum)')) + 1;

/** launch: Windows with Microsoft's C# extension (the clr debugger), Linux with Mono Debug, macOS the C# extension */
const LAUNCH = windows ? { csharp: true, microsoftOnly: true, ownHome: true }
    : process.platform === 'linux' ? { csharp: true, monoDebug: true, ownHome: true }
        : { csharp: true, ownHome: true };

export default {
    id: 'S-netfx', title: '.NET Framework projects', from: 'fixture:net-framework',
    fixture: { folder: 'NetFramework', rename: { 'NetFramework.sln': null }, settings: { 'shinobi.debug.console': 'internalConsole' } },
    leaves: 'NetFramework as the fixture (.slnx); the last step leaves NetFramework.sln open',
    launch: LAUNCH,
    steps: [
        {
            id: 'S-netfx.1', title: 'net48 on the .slnx: the tree, Build, Select Framework, the NuGet manager installing and removing a package', budget: 900, detour: true,
            tour: {
                do: 'Open Legacy.App > Dependencies > Packages and Multi.Lib; **Build** on the solution; **Select Framework**; **Manage NuGet Packages...** on Legacy.App: install Fx.Pkg from the local feed, then uninstall it.',
                expect: 'Program.cs, Newtonsoft.Json (13.0.3), Greeter.cs; the build writes Legacy.App.exe (net48) and Multi.Lib.dll for both frameworks; Select Framework lists net48 and netN.0; "Successfully installed Fx.Pkg" and "Successfully uninstalled", the PackageReference comes and goes.',
                doc: 'docs/run-and-debug.md',
            },
            run: ctx => netFramework(ctx, 'slnx'),
            expect: recorded(NET_FRAMEWORK),
        },
        {
            id: 'S-netfx.2', title: 'Outside Windows Set as Startup Project on net48 writes a Startup of the type mono', budget: 300, detour: true, only: ['linux', 'macos'],
            tour: { do: 'Right-click Legacy.App, **Set as Startup Project**.', expect: 'launch.json\'s Startup has the type mono and the program Legacy.App.exe.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await clrSetup(ctx);
                ctx.record('type-mono', startupOf(ctx)?.type === 'mono', json(startupOf(ctx)));
                ctx.record('program-exe', /Legacy\.App\.exe$/.test(startupOf(ctx)?.program ?? ''), json(startupOf(ctx)));
            },
            expect: recorded(['startup-written', 'type-mono', 'program-exe']),
        },
        {
            id: 'S-netfx.3', title: 'Windows: F5 on net48 with the clr debugger (Any CPU, x64, native packages; Prefer32Bit and x86 refused with our message)', budget: 1800, detour: true,
            only: ['windows'], needs: ['env:CODE_EXECUTABLE'],
            tour: {
                do: 'Set Legacy.App as the startup project; a breakpoint in Program.cs; **F5** as it is, with PlatformTarget x64, with Microsoft.Data.Sqlite (native files), **Ctrl+F5**; then Prefer32Bit true and PlatformTarget x86.',
                expect: 'Startup has the type clr; F5 stops at the breakpoint in a 64-bit process each time (the native packages through bin/Debug/net48/win-x64); Ctrl+F5 runs the normal 32-bit build; Prefer32Bit and x86 say why instead of the debugger\'s "can only debug x64 processes".',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { writeFileWhenFree } = await import('../../files.mjs');
                const sizeFile = ctx.at('size.txt');
                const project = ctx.at('Legacy.App/Legacy.App.csproj');
                const size = () => { try { return readFileSync(sizeFile, 'utf8').trim() || undefined; } catch { return undefined; } };
                await clrSetup(ctx);
                await focusFile(ctx, 'Legacy.App/Program.cs', CLR_LINE);
                ctx.record('breakpoint', await breakpointHere(ctx));
                ctx.record('type-clr', startupOf(ctx)?.type === 'clr', json(startupOf(ctx)));
                const toolbar = win.locator('.debug-toolbar');
                const stopSession = async () => {
                    if (await toolbar.isVisible().catch(() => false)) await win.keyboard.press('Shift+F5');
                    await ctx.waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
                };
                /** Writes the project when `setup` is given, presses F5 and records what `expected` says */
                const f5 = async (label, setup, expected) => {
                    if (setup) {
                        await writeFileWhenFree(ctx.at('Legacy.App/Native.cs'), setup.native ?? NATIVE_NONE);
                        await writeFileWhenFree(project, CLR_PROJECT(setup.properties ?? '', setup.packages ?? ''));
                    }
                    if (expected.normalStartup) {
                        ctx.record('normal-startup', await ctx.waitFor(() => /bin\/Debug\/net48\/Legacy\.App\.exe$/.test(startupOf(ctx)?.program ?? ''), 60), `${label}: ${json(startupOf(ctx))}`);
                    }
                    rmSync(sizeFile, { force: true });
                    await L.clearToasts(win);
                    await focusFile(ctx, 'Legacy.App/Program.cs', CLR_LINE);
                    await win.keyboard.press('F5');
                    if (expected.stops) {
                        const stopped = await ctx.waitFor(() => pausedAt(ctx), 300);
                        const line = await cursorLine(ctx);
                        ctx.record('stops', stopped && line === CLR_LINE, `${label}: stopped ${stopped}, line ${line}; ${await messages(ctx)}`);
                        await ctx.waitFor(() => size() !== undefined, 10);
                        ctx.record('64-bit', size() === '8', `${label}: size.txt ${size()}`);
                    } else {
                        const toast = await L.waitForToast(win, expected.message, 300);
                        ctx.record('says', !!toast, `${label}: ${await messages(ctx)}`);
                        ctx.record('no-session', await ctx.waitFor(async () => !await toolbar.isVisible().catch(() => false), 30), label);
                        const text = await messages(ctx);
                        ctx.record('not-debuggers-own', !/can only debug x64/i.test(text), `${label}: ${text}`);
                    }
                    await stopSession();
                };
                await f5('Any CPU', undefined, { stops: true });
                await f5('x64', { properties: '\n    <PlatformTarget>x64</PlatformTarget>' }, { stops: true });
                const written = CLR_PROJECT('', SQLITE_PACKAGES);
                await f5('native packages', { packages: SQLITE_PACKAGES, native: NATIVE_SQLITE }, { stops: true });
                ctx.record('native-startup-x64', /bin\/Debug\/net48\/win-x64\/Legacy\.App\.exe$/.test(startupOf(ctx)?.program ?? ''), json(startupOf(ctx)));
                ctx.record('native-x64-build', existsSync(ctx.at('Legacy.App/bin/Debug/net48/win-x64/Legacy.App.exe')));
                ctx.record('native-project-kept', readFileSync(project, 'utf8') === written, readFileSync(project, 'utf8'));
                await f5('native packages, again', undefined, { stops: true });
                // Ctrl+F5 runs the normal build
                rmSync(sizeFile, { force: true });
                await L.clearToasts(win);
                await focusFile(ctx, 'Legacy.App/Program.cs', CLR_LINE);
                await win.keyboard.press('Control+F5');
                await ctx.waitFor(() => size() !== undefined, 300);
                ctx.record('ctrl-f5-32-bit', size() === '4', `size.txt: ${size()}; ${await messages(ctx)}`);
                ctx.record('ctrl-f5-startup-x64', /win-x64\/Legacy\.App\.exe$/.test(startupOf(ctx)?.program ?? ''), json(startupOf(ctx)));
                await stopSession();
                await f5('Prefer32Bit', { properties: '\n    <Prefer32Bit>true</Prefer32Bit>' }, { stops: false, normalStartup: true, message: /Legacy\.App\.exe is built for Any CPU with Prefer32Bit/ });
                await f5('x86', { properties: '\n    <PlatformTarget>x86</PlatformTarget>' }, { stops: false, normalStartup: true, message: /Legacy\.App\.exe runs as a 32-bit \(x86\) process/ });
                await endDebugging(ctx);
            },
            expect: recorded(['startup-written', 'breakpoint', 'type-clr', 'stops', '64-bit', 'native-startup-x64', 'native-x64-build', 'native-project-kept', 'ctrl-f5-32-bit', 'ctrl-f5-startup-x64', 'normal-startup', 'says', 'no-session', 'not-debuggers-own']),
        },
        {
            id: 'S-netfx.4', title: 'Linux: F5 and Ctrl+F5 on net48 under Mono with the profile; net48;netN.0 debugs netN.0; Select Framework > net48 back to Mono', budget: 1500, detour: true,
            only: ['linux'], needs: ['mono'],
            tour: {
                do: 'Legacy.App (it writes started.json) with a launch profile (args, MARKER) as the startup project: **F5**, **Ctrl+F5**; write `<TargetFrameworks>net48;netN.0</TargetFrameworks>` into the open project, **F5**; **Select Framework** > net48, **F5**.',
                expect: 'F5 runs it under Mono in the debugger (Startup type mono) with the profile\'s args and MARKER, Ctrl+F5 without a debugger; with netN.0 Startup is coreclr and it runs on .NET N in the debugger; after Select Framework > net48 it is Mono again.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const started = ctx.at('started.json');
                const project = ctx.at('Legacy.App/Legacy.App.csproj');
                writeFiles(ctx, {
                    'Legacy.App/Program.cs': MONO_PROGRAM(started),
                    'Legacy.App/Properties/launchSettings.json': JSON.stringify({
                        profiles: { 'Legacy.App': { commandName: 'Project', commandLineArgs: 'one "two words"', environmentVariables: { MARKER: 'from-profile' } } },
                    }, null, 2),
                });
                await restore(ctx, 'NetFramework.slnx');
                const toolbar = win.locator('.debug-toolbar');
                /** Starts with the key; what the program wrote (undefined when it did not start in time) */
                const run = async combo => {
                    rmSync(started, { force: true });
                    await focusFile(ctx, 'Legacy.App/Program.cs');
                    await win.keyboard.press(combo);
                    await ctx.waitFor(() => !!jsonFile(started), 240, 1000);
                    // the program ends at once: its session too
                    await ctx.waitFor(async () => !await toolbar.isVisible().catch(() => false), 60);
                    if (await toolbar.isVisible().catch(() => false)) await win.keyboard.press('Shift+F5');
                    return jsonFile(started);
                };
                ctx.record('startup-written', await startupLegacyApp(ctx), json(startupOf(ctx)));
                const args = out => json(out?.args) === json(['one', 'two words']);

                let out = await run('F5');
                ctx.record('f5-type-mono', startupOf(ctx)?.type === 'mono', json(startupOf(ctx)));
                ctx.record('f5-under-mono', !!out?.mono && /Mono/.test(out?.framework ?? ''), json(out));
                ctx.record('f5-debugger', out?.debuggerAttached === true, json(out));
                ctx.record('f5-marker', out?.marker === 'from-profile', json(out));
                ctx.record('f5-args', args(out), json(out));

                out = await run('Control+F5');
                ctx.record('ctrl-f5-mono', !!out?.mono, json(out));
                ctx.record('ctrl-f5-no-debugger', out?.debuggerAttached === false, json(out));
                ctx.record('ctrl-f5-marker-args', out?.marker === 'from-profile' && args(out), json(out));

                writeFileSync(project, readFileSync(project, 'utf8').replace('<TargetFramework>net48</TargetFramework>', `<TargetFrameworks>net48;${tfm()}</TargetFrameworks>`));
                ctx.record('rewritten', await ctx.waitFor(() => startupOf(ctx)?.type === 'coreclr', 90), json(startupOf(ctx)));
                out = await run('F5');
                ctx.record('multi-coreclr', startupOf(ctx)?.type === 'coreclr' && (startupOf(ctx)?.program ?? '').includes(tfm()), json(startupOf(ctx)));
                ctx.record('multi-dotnet', !out?.mono && new RegExp(`\\.NET ${appMajor()}\\b`).test(out?.framework ?? ''), json(out));
                ctx.record('multi-debugger', out?.debuggerAttached === true, json(out));

                await L.runCommand(win, 'Select Framework');
                await L.pickQuick(win, /^net48\b/);
                ctx.record('net48-written', await ctx.waitFor(() => /net48/.test(startupOf(ctx)?.program ?? ''), 15), json(startupOf(ctx)));
                out = await run('F5');
                ctx.record('select-type-mono', startupOf(ctx)?.type === 'mono' && /net48/.test(startupOf(ctx)?.program ?? ''), json(startupOf(ctx)));
                ctx.record('select-mono-debugger', !!out?.mono && out?.debuggerAttached === true, json(out));
                ctx.record('select-marker', out?.marker === 'from-profile', json(out));
                await endDebugging(ctx);
            },
            expect: recorded(['startup-written', 'f5-type-mono', 'f5-under-mono', 'f5-debugger', 'f5-marker', 'f5-args', 'ctrl-f5-mono', 'ctrl-f5-no-debugger', 'ctrl-f5-marker-args', 'rewritten', 'multi-coreclr', 'multi-dotnet', 'multi-debugger', 'net48-written', 'select-type-mono', 'select-mono-debugger', 'select-marker']),
        },
        {
            id: 'S-netfx.5', title: 'Windows: net472 test projects discovered, run, and debugged with the clr debugger', budget: 1200, detour: true, only: ['windows'],
            tour: {
                do: 'Add Fx/Fx.XUnit2 (xUnit v2) and Fx/Fx.XUnit3 (xUnit v3, net472) to the solution; **Refresh Tests**; **Run Tests**; a breakpoint in Fx2Adds and Fx3Adds, **Debug Test** on each.',
                expect: 'Every test is listed; the passing ones pass, the two FailsOnPurpose fail; the debugger stops at each breakpoint and the test passes after Continue.',
                doc: 'docs/tests.md',
            },
            run: net472,
            expect: recorded(['discovered', 'passed', 'failed', 'breakpoint-set', 'debugger-stops', 'passed-after-continue']),
        },
        {
            id: 'S-netfx.6', title: 'Linux and macOS with Mono: net472 test projects run through the Mono runner copy; Debug Test is refused', budget: 1200, detour: true,
            only: ['linux', 'macos'], needs: ['mono'],
            tour: {
                do: 'Add Fx/Fx.XUnit2 and Fx/Fx.XUnit3 (net472) to the solution; **Refresh Tests**; **Run Tests**; **Debug Test** on Fx2Adds and Fx3Adds.',
                expect: 'Every test is listed and run (FailsOnPurpose failed); vstest-mono-18.0.1 is in the extension\'s global storage, not in the shared temp folder; Debug Test says "Debugging .NET Framework tests is not supported outside Windows" and starts no session.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                if (!hasMono()) throw new Error('no mono on the PATH');
                await net472(ctx);
            },
            expect: recorded(['discovered', 'passed', 'failed', 'runner-copy', 'testhost-link', 'no-other-user', 'no-half-copy', 'no-shared-copy', 'breakpoint-set', 'refused', 'no-session']),
        },
        {
            id: 'S-netfx.7', title: 'A test project on net8.0;net9.0;net472: one item per framework, Run Test and Debug Test on one framework\'s test', budget: 1200, detour: true,
            needs: ['runtime:8'],
            tour: {
                do: 'Add Multi/UnitTests (xUnit v2, net8.0;net9.0;net472) to the solution; **Refresh Tests**; **Run Test** on Adds of net8.0; a breakpoint in it, **Debug Test**.',
                expect: 'UnitTests (net8.0), (net9.0) and (net472); a framework without its runtime says why; only Adds (net8.0) gets a result; the debugger stops at the breakpoint, Adds passed after Continue.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const runtimes = (await runIn(ctx, 'dotnet', ['--list-runtimes'], { seconds: 60 })).out;
                const hasRuntime = major => new RegExp(`^Microsoft\\.NETCore\\.App ${major}\\.`, 'm').test(runtimes);
                const runs = { 'net8.0': hasRuntime(8), 'net9.0': hasRuntime(9), net472: windows || hasMono() };
                ctx.note(`runtimes: ${json(runs)}`);
                writeFiles(ctx, {
                    'Multi/UnitTests/UnitTests.csproj': `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFrameworks>net8.0;net9.0;net472</TargetFrameworks>
    <LangVersion>latest</LangVersion>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NETFramework.ReferenceAssemblies" Version="1.0.3" PrivateAssets="all" />
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageReference Include="xunit" Version="2.9.3" />
    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />
  </ItemGroup>
</Project>
`,
                    'Multi/UnitTests/CalculatorTests.cs': MULTI_TESTS,
                });
                addToSlnx(ctx, ['Multi/UnitTests/UnitTests.csproj']);
                await restore(ctx, 'NetFramework.slnx');
                const frameworks = ['net8.0', 'net9.0', 'net472'];
                const item = framework => `UnitTests (${framework})`;
                const key = (framework, test) => `${item(framework)} > Multi.Tests > CalculatorTests > ${test}`;
                const t = await testing(ctx);
                await t.show();
                await ctx.waitFor(async () => (await t.rowTexts()).some(text => text.startsWith('UnitTests')), 60);
                await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                let entries = [];
                const runnable = frameworks.filter(f => runs[f]);
                const explained = f => { const why = `${entries.find(e => e.key === item(f))?.description ?? ''} ${t.leaves(entries, `${item(f)} >`).map(e => e.text).join(' ')}`; return why.trim() !== '' && !/not built yet/.test(why); };
                await ctx.waitFor(async () => { entries = await t.walk(300); return runnable.every(f => t.leaves(entries, `${item(f)} >`).length >= 4) && frameworks.filter(f => !runs[f]).every(explained); }, 400, 2000);
                const top = entries.filter(e => e.level === 1).map(e => e.name);
                ctx.record('three-items', frameworks.every(f => top.includes(item(f))), json(top));
                for (const framework of frameworks) {
                    const below = t.leaves(entries, `${item(framework)} >`);
                    const tests = below.filter(e => e.state);
                    if (runs[framework]) {
                        ctx.record('tests-listed', tests.length >= 4 && tests.some(e => e.name === 'Adds'), `${framework}: ${brief(tests)}`);
                    } else {
                        const why = `${entries.find(e => e.key === item(framework))?.description ?? ''} ${below.map(e => e.text).join(' | ')}`;
                        ctx.record('says-why', tests.length === 0 && /runtime|Mono|install|framework/i.test(why), `${framework}: ${why}`);
                    }
                }
                // (with every runtime there, as on a machine with .NET 9 and Mono, the old check had nothing to say here either)
                if (frameworks.every(f => runs[f])) ctx.record('says-why', true, 'every framework has its runtime here: no framework to explain (the old check skipped this)');

                await t.clearResults();
                entries = await t.runAndRead(async () => t.rowAction(await t.rowOf(key('net8.0', 'Adds')), 'Run Test'), all => hasResult(all.find(e => e.key === key('net8.0', 'Adds'))));
                ctx.record('adds-passed', entries.find(e => e.key === key('net8.0', 'Adds'))?.state === 'passed', brief(entries.filter(e => e.name === 'Adds')));
                const others = t.leaves(entries).filter(e => e.key !== key('net8.0', 'Adds') && hasResult(e));
                ctx.record('others-not-run', others.length === 0, brief(others));

                await t.clearResults();
                await focusFile(ctx, 'Multi/UnitTests/CalculatorTests.cs', MULTI_LINE);
                ctx.record('breakpoint-set', await breakpointHere(ctx));
                await t.rowAction(await t.rowOf(key('net8.0', 'Adds')), 'Debug Test');
                const stopped = await ctx.waitFor(() => pausedAt(ctx), 240);
                const at = await cursorLine(ctx);
                ctx.record('debug-stops', stopped && at === MULTI_LINE, `stopped ${stopped}, line ${at}${stopped ? '' : `, Debug Console: ${(await win.locator('.repl').first().innerText({ timeout: 1000 }).catch(() => '')).slice(-600)}`}`);
                await ctx.waitFor(async () => {
                    const button = win.locator('.debug-toolbar .codicon-debug-continue');
                    if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
                    return !await win.locator('.debug-toolbar').isVisible().catch(() => false) && !await t.running();
                }, 60, 1500);
                await ctx.waitFor(async () => { entries = await t.walk(300); return hasResult(entries.find(e => e.key === key('net8.0', 'Adds'))); }, 60, 1000);
                ctx.record('passed-after-continue', entries.find(e => e.key === key('net8.0', 'Adds'))?.state === 'passed', brief(entries.filter(e => e.name === 'Adds')));
                await endDebugging(ctx);
            },
            expect: recorded(['three-items', 'tests-listed', 'says-why', 'adds-passed', 'others-not-run', 'breakpoint-set', 'debug-stops', 'passed-after-continue']),
        },
        {
            id: 'S-netfx.8', title: 'net48 on the .sln: the tree, Build, Select Framework, the NuGet manager (NetFramework.sln instead of the .slnx)', budget: 900, detour: true,
            tour: {
                do: 'Replace NetFramework.slnx with NetFramework.sln; **Developer: Reload Window**; then as on the .slnx.',
                expect: 'The same as on the .slnx.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                cpSync(join(FIXTURE, 'NetFramework.sln'), ctx.at('NetFramework.sln'));
                rmSync(ctx.at('NetFramework.slnx'));
                await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
                const opened = await ctx.waitFor(async () => {
                    const tree = await ctx.L.openSolutionExplorer(ctx.win).catch(() => undefined);
                    return !!tree && /NetFramework/.test(await tree.locator('.tree-node .node-name').first().textContent({ timeout: 1000 }).catch(() => ''));
                }, 120, 1000);
                if (!opened) throw new Error('after Reload Window the Solution Explorer does not show NetFramework.sln');
                await netFramework(ctx, 'sln');
            },
            expect: recorded(NET_FRAMEWORK),
        },
    ],
};
