// docs/tests.md, ".NET Framework test projects" (GitHub issue #20, reported on Windows): net472 test projects in the Test Explorer, in the
// real VS Code with Microsoft's C# extension. A generated solution with two SDK-style net472 test projects that build anywhere
// (Microsoft.NETFramework.ReferenceAssemblies):
// - Fx.XUnit2: xUnit v2 on VSTest (Fx2Adds, Fx2Subtracts, Fx2FailsOnPurpose and the theory Fx2Theory with two cases)
// - Fx.XUnit3: xUnit v3 on Microsoft.Testing.Platform, its own .exe (Fx3Adds, Fx3Multiplies, Fx3FailsOnPurpose)
// Where the tests can run (Windows: .NET Framework itself; Linux and macOS: Mono, when `mono` is on the PATH):
// - the refresh builds both projects and discovers every test
// - Run All Tests: the passing tests pass, the two FailsOnPurpose fail
// - Debug Test on Fx2Adds and Fx3Adds with a breakpoint in each: on Windows the debugger stops there (Microsoft's `clr` debugger, the C#
//   debugger for .NET Framework; coreclr cannot attach to it); elsewhere it is refused with the message that .NET Framework tests can't be
//   debugged outside Windows, and no debug session starts
// - with Mono: the xUnit v2 project (VSTest) runs through the runner copy in the extension's global storage (`vstest-mono-18.0.1`, with
//   vstest.console.exe and TestHostNetFramework linking back to the folder; no other user can change it), none in the shared temp folder
// Without Mono (Linux CI): the tests of both projects report that Mono is needed.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { tempRoot, launch, openSolutionExplorer, settle, check, part, pickMenu, screenshotFailure } from './lib.mjs';

const windows = process.platform === 'win32';
const hasMono = !windows && (() => { try { execFileSync('mono', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const canRun = windows || hasMono;
console.log(`      ${process.platform}: ${windows ? '.NET Framework' : hasMono ? 'Mono' : 'no Mono'}`);

const XUNIT2 = `using Xunit;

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
const XUNIT3 = `using Xunit;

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
const BREAKPOINT_LINE = XUNIT2.split('\n').findIndex(line => line.includes('Assert.Equal(5, sum)')) + 1;
const referenceAssemblies = '    <PackageReference Include="Microsoft.NETFramework.ReferenceAssemblies" Version="1.0.3" PrivateAssets="all" />\n';
const files = {
    'Fx.slnx': '<Solution>\n  <Project Path="Fx.XUnit2/Fx.XUnit2.csproj" />\n  <Project Path="Fx.XUnit3/Fx.XUnit3.csproj" />\n</Solution>\n',
    'Fx.XUnit2/Fx.XUnit2.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n    <LangVersion>latest</LangVersion>\n    <IsPackable>false</IsPackable>\n  </PropertyGroup>\n  <ItemGroup>\n'
        + referenceAssemblies
        + '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />\n    <PackageReference Include="xunit" Version="2.9.3" />\n    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />\n  </ItemGroup>\n</Project>\n',
    'Fx.XUnit2/CalculatorTests.cs': XUNIT2,
    'Fx.XUnit3/Fx.XUnit3.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n    <OutputType>Exe</OutputType>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n  <ItemGroup>\n'
        + referenceAssemblies
        + '    <PackageReference Include="xunit.v3" Version="3.2.2" />\n  </ItemGroup>\n</Project>\n',
    'Fx.XUnit3/CalculatorTests.cs': XUNIT3,
    '.vscode/settings.json': '{}\n',
};
const started = Date.now();
const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'Fx');
for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), text);
}
execSync('dotnet restore Fx.slnx', { cwd: folder, stdio: 'ignore' });

// Windows: only Microsoft's C# extension (its clr debugger), as in chain/side/netfx.mjs. With both (CI links the Open VSX one too when
// another check of the job needs it) each registers the clr type and whichever activates first gets it: under the Open VSX one's
// netcoredbg, which debugs .NET (Core) only, Debug Test ran Fx2Adds in 31 ms without stopping (Windows CI run 52580225804)
const { app, win } = await launch({ work, folder }, { csharp: true, ...(windows ? { microsoftOnly: true } : {}), args: ['--password-store=basic'] });
try {
    await settle(win, await openSolutionExplorer(win));
    const testingTab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Testing"])');
    const showTesting = async () => { if (await testingTab.getAttribute('aria-expanded') !== 'true') await testingTab.click(); await win.waitForTimeout(500); };
    await showTesting();

    const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');
    const rowTexts = () => rows.allInnerTexts().catch(() => []);
    const read = () => rows.evaluateAll(l => l.map(e => ({
        text: e.innerText.replace(/\s+/g, ' ').trim(),
        state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|skipped|unset)-icon/)?.[1] ?? '',
    })));
    /** Every row of the Testing view (a virtual list: collected while opening and walking down), by name without a run's duration */
    const walk = async () => {
        await showTesting();
        const seen = new Map();
        await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
        await win.keyboard.press('Home');
        for (let i = 0; i < 30; i++) {
            await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(120);
            await win.keyboard.press('ArrowDown');
            await win.waitForTimeout(40);
            for (const row of await read()) seen.set(row.text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, ''), row);
        }
        return seen;
    };
    /** Waits for the condition by the clock: a condition that walks the Testing view takes seconds itself */
    const waitFor = async (condition, seconds) => {
        for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    /** The text of every terminal in the window: the Test Results panel shows a run's output in one */
    const outputText = async () => (await win.locator('.xterm-rows').allInnerTexts().catch(() => [])).join('\n').replace(/\s+/g, ' ');
    const toolbar = win.locator('.debug-toolbar');
    const continueButton = toolbar.locator('.codicon-debug-continue');
    const pausedLine = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const openAt = async (file, line) => {
        await win.keyboard.press('Control+p');
        await win.keyboard.type(file);
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(2000);
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
    };
    const testNames = ['Fx2Adds', 'Fx2Subtracts', 'Fx2FailsOnPurpose', 'Fx2Theory', 'Fx3Adds', 'Fx3Multiplies', 'Fx3FailsOnPurpose'];

    await part('discovery', async () => {
        await waitFor(async () => (await rowTexts()).some(t => t.includes('Fx.XUnit')), 60);
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        let seen = new Map();
        const mono = async () => /need Mono/.test(`${(await rowTexts()).join(' ')} ${await outputText()}`);
        await waitFor(async () => { seen = await walk(); return testNames.every(name => seen.has(name)) || (!canRun && await mono()); }, canRun ? 300 : 120);
        console.log(`      the Testing view: ${JSON.stringify([...seen.values()])}`);
        if (canRun) {
            check('every test of both net472 projects is discovered', testNames.every(name => seen.has(name)), JSON.stringify([...seen.keys()]));
        } else {
            // Without Mono, discovery lists the projects without tests (their tests need Mono to be read); the run says why (next part).
            // Discovery itself does not always say it: on CI's ubuntu runner the rows were the two projects only (run 50165118541)
            const rows = await rowTexts();
            check('without Mono: both net472 projects are listed', ['Fx.XUnit2', 'Fx.XUnit3'].every(name => rows.some(row => row.includes(name))), JSON.stringify(rows));
        }
    });

    await part('Run All Tests', async () => {
        await runAll();
        let seen = new Map();
        await waitFor(async () => {
            if (!canRun) return /need Mono/.test(await outputText());
            seen = await walk();
            return ['Fx2Adds', 'Fx3Adds', 'Fx2FailsOnPurpose', 'Fx3FailsOnPurpose'].every(name => ['passed', 'failed', 'error'].includes(seen.get(name)?.state));
        }, canRun ? 300 : 120);
        console.log(`      after the run: ${JSON.stringify([...seen.values()])}`);
        if (canRun) {
            for (const name of ['Fx2Adds', 'Fx2Subtracts', 'Fx3Adds', 'Fx3Multiplies']) check(`${name} passed`, seen.get(name)?.state === 'passed', JSON.stringify(seen.get(name)));
            for (const name of ['Fx2FailsOnPurpose', 'Fx3FailsOnPurpose']) check(`${name} failed`, seen.get(name)?.state === 'failed', JSON.stringify(seen.get(name)));
        } else {
            const text = await outputText();
            check('without Mono: the run says Mono is needed', /need Mono/.test(text), text.slice(-1500));
        }
    });

    if (hasMono) {
        await part('the Mono runner copy', async () => {
            // the extension's global storage in the run's profile (this extension's ID: publisher.name)
            const storage = join(work, 'profile/User/globalStorage/shinobi.dotnet-studio');
            const copy = join(storage, 'vstest-mono-18.0.1');
            check('the runner copy is in the extension\'s global storage (vstest-mono-18.0.1/vstest.console.exe)', existsSync(join(copy, 'vstest.console.exe')),
                existsSync(storage) ? JSON.stringify(readdirSync(storage)) : `no ${storage}`);
            check('its TestHostNetFramework links back to the folder', lstatSync(join(copy, 'TestHostNetFramework'), { throwIfNoEntry: false })?.isSymbolicLink() === true
                && existsSync(join(copy, 'TestHostNetFramework', 'vstest.console.exe')));
            check('no other user can change it', existsSync(copy) && (statSync(copy).mode & 0o022) === 0, existsSync(copy) ? (statSync(copy).mode & 0o777).toString(8) : 'missing');
            check('no half-done copy and no download project left next to it', existsSync(storage) && readdirSync(storage).filter(name => /^(vstest-mono|download-)/.test(name)).join() === 'vstest-mono-18.0.1', existsSync(storage) ? JSON.stringify(readdirSync(storage)) : '');
            const shared = join(tempRoot, `shinobi-dotnet-${userInfo().username}`);
            check('no runner copy in the shared temp folder', !existsSync(shared) || !readdirSync(shared).some(name => name.startsWith('vstest-mono') && statSync(join(shared, name)).mtimeMs >= started), existsSync(shared) ? JSON.stringify(readdirSync(shared)) : '');
        });
    }

    /** Debug Test from the Testing view on `name` with a breakpoint in it */
    const debugTest = async (label, file, name) => {
        await openAt(file, BREAKPOINT_LINE);
        await editor().locator('.view-lines').first().focus().catch(() => {});
        const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
        if (await glyphs() === 0) await win.keyboard.press('F9');
        check(`${label}: the breakpoint is set`, await waitFor(async () => await glyphs() > 0, 5));
        await walk();
        const row = rows.filter({ hasText: new RegExp(`^${name}`) }).first();
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await row.click({ button: 'right' });
        await pickMenu(win, ['Debug Test']);
        if (windows) {
            const stopped = await waitFor(async () => await continueButton.isVisible().catch(() => false) && await pausedLine() > 0, 240);
            if (!stopped) await screenshotFailure(win);
            const line = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
            check(`${label}: the debugger stops at the breakpoint (line ${BREAKPOINT_LINE})`, stopped && line === BREAKPOINT_LINE, `stopped ${stopped}, line ${line}; ${(await outputText()).slice(-1500)}`);
            for (let i = 0; i < 20 && await toolbar.isVisible().catch(() => false); i++) {
                if (await continueButton.isVisible().catch(() => false)) await continueButton.click().catch(() => {});
                await win.waitForTimeout(1500); // deliberate: the pause of the polling loop above (Continue until the debug toolbar goes)
            }
            const seen = await walk();
            check(`${label}: ${name} passed after Continue`, seen.get(name)?.state === 'passed', JSON.stringify(seen.get(name)));
        } else {
            const refused = await waitFor(async () => /not supported outside Windows/.test(await outputText()), 120);
            check(`${label}: refused with "Debugging .NET Framework tests is not supported outside Windows"`, refused, (await outputText()).slice(-1500));
            check(`${label}: no debug session started`, !await toolbar.isVisible().catch(() => false));
        }
        if (await toolbar.isVisible().catch(() => false)) {
            await win.keyboard.press('Shift+F5');
            await waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
        }
    };

    if (canRun) {
        await part('Debug Test, VSTest (xUnit v2)', () => debugTest('VSTest', 'Fx.XUnit2/CalculatorTests.cs', 'Fx2Adds'));
        await part('Debug Test, Microsoft.Testing.Platform (xUnit v3)', () => debugTest('MTP', 'Fx.XUnit3/CalculatorTests.cs', 'Fx3Adds'));
    }

    async function runAll() {
        await showTesting();
        await win.getByRole('button', { name: /^Run Tests$|Run All Tests/i }).first().click();
    }
} finally {
    await app.close();
}
