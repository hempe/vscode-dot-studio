// P7's helpers of the .NET Framework side tours (S-netfx, S-netfx-no-mono, S-netfx-mono-hidden): launch.json's Startup configuration,
// Program.cs focused for a key (a key pressed in a webview is lost), the Testing view's rows by name, the two net472 test projects.
// Everything through `ctx` (no lib.mjs at the top level).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { escapeRegExp } from '../steps-lib.mjs';
import { testing } from './p7.mjs';

export const windows = process.platform === 'win32';
/** `mono` on the PATH (the .NET Framework apps and tests outside Windows) */
export const hasMono = () => { try { execFileSync('mono', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };

/** launch.json's Startup configuration (the extension writes it), or undefined */
export function startupOf(ctx) {
    try {
        const text = readFileSync(ctx.at('.vscode', 'launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
        return JSON.parse(text).configurations.find(c => c.name === 'Startup');
    } catch { return undefined; }
}

/** A JSON file a program wrote, or undefined while it is missing or half written */
export function jsonFile(path) {
    try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return undefined; }
}

const activeEditor = ctx => ctx.win.locator('.editor-group-container.active .monaco-editor').first();
const editorFocused = ctx => ctx.win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor'));

/** `path` open by Quick Open, the focus in its editor, the cursor on `line` when given */
export async function focusFile(ctx, path, line) {
    const { win } = ctx;
    await win.keyboard.press('Escape');
    await win.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }).catch(() => {});
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(path);
    const name = path.split('/').pop();
    await ctx.L.pickQuick(win, new RegExp(`^${escapeRegExp(name)}\\b`), 15);
    await ctx.waitFor(async () => await activeEditor(ctx).isVisible(), 15, 200);
    await ctx.waitFor(async () => {
        if (await editorFocused(ctx)) return true;
        await activeEditor(ctx).locator('.view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
        return false;
    }, 10, 300);
    if (line) {
        await win.keyboard.press('Control+g');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await ctx.waitFor(async () => Number((await win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0) === line, 10, 200);
    }
}

/** The breakpoint glyphs in the active editor */
export const breakpointGlyphs = ctx => activeEditor(ctx).locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
/** A breakpoint at the cursor's line unless the line has one (F9) */
export async function breakpointHere(ctx) {
    if (await breakpointGlyphs(ctx) === 0) await ctx.win.keyboard.press('F9');
    return ctx.waitFor(async () => await breakpointGlyphs(ctx) > 0, 5, 200);
}
/** The debugger paused at a line: the toolbar's Continue and the paused-line decoration */
export const pausedAt = async ctx => await ctx.win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false)
    && await ctx.win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await ctx.win.locator('.monaco-editor .codicon-debug-stackframe').count() > 0;
/** The line of the editor's cursor (the status bar's "Ln n") */
export const cursorLine = async ctx => Number((await ctx.win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
/** Continue until the debug toolbar is gone (at most `seconds`) */
export async function continueUntilGone(ctx, seconds = 60) {
    const toolbar = ctx.win.locator('.debug-toolbar');
    const button = toolbar.locator('.codicon-debug-continue');
    return ctx.waitFor(async () => {
        if (await button.isVisible().catch(() => false)) await button.click().catch(() => {});
        return !await toolbar.isVisible().catch(() => false);
    }, seconds, 1500);
}
/** No debug session left (Shift+F5), every breakpoint removed */
export async function endDebugging(ctx) {
    const toolbar = ctx.win.locator('.debug-toolbar');
    if (await toolbar.isVisible().catch(() => false)) await ctx.win.keyboard.press('Shift+F5');
    await ctx.waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
    await ctx.L.runCommand(ctx.win, 'Debug: Remove All Breakpoints').catch(() => {});
}
/** The texts of the notifications and of a modal dialog */
export const messages = async ctx => [
    ...await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []),
    ...await ctx.win.locator('.monaco-dialog-box').allInnerTexts().catch(() => []),
].join('\n').replace(/\s+/g, ' ');

/** Set as Startup Project on Legacy.App in the Solution Explorer; until launch.json has a Startup configuration */
export async function startupLegacyApp(ctx) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['NetFramework']);
    await ctx.L.contextMenu(ctx.win, tree, 'Legacy.App', ['Set as Startup Project']);
    return ctx.waitFor(() => !!startupOf(ctx), 15);
}

// check-net472-tests.mjs: two net472 test projects that build anywhere (S-netfx.5/.6 with them added to NetFramework.slnx,
// S-netfx-mono-hidden in a solution of their own)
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
export const FX_LINE = FX2.split('\n').findIndex(line => line.includes('Assert.Equal(5, sum)')) + 1;
const REFERENCE_ASSEMBLIES = '    <PackageReference Include="Microsoft.NETFramework.ReferenceAssemblies" Version="1.0.3" PrivateAssets="all" />\n';
export const FX_FILES = {
    'Fx/Fx.XUnit2/Fx.XUnit2.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n    <LangVersion>latest</LangVersion>\n    <IsPackable>false</IsPackable>\n  </PropertyGroup>\n  <ItemGroup>\n'
        + REFERENCE_ASSEMBLIES
        + '    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />\n    <PackageReference Include="xunit" Version="2.9.3" />\n    <PackageReference Include="xunit.runner.visualstudio" Version="3.1.4" />\n  </ItemGroup>\n</Project>\n',
    'Fx/Fx.XUnit2/CalculatorTests.cs': FX2,
    'Fx/Fx.XUnit3/Fx.XUnit3.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net472</TargetFramework>\n    <OutputType>Exe</OutputType>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n  <ItemGroup>\n'
        + REFERENCE_ASSEMBLIES
        + '    <PackageReference Include="xunit.v3" Version="3.2.2" />\n  </ItemGroup>\n</Project>\n',
    'Fx/Fx.XUnit3/CalculatorTests.cs': FX3,
};
export const FX_TESTS = ['Fx2Adds', 'Fx2Subtracts', 'Fx2FailsOnPurpose', 'Fx2Theory', 'Fx3Adds', 'Fx3Multiplies', 'Fx3FailsOnPurpose'];

/** The Testing view's rows by name without a run's duration (a virtual list: collected while opening and walking down) */
export async function walkNames(ctx) {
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
export const outputText = async ctx => (await ctx.win.locator('.xterm-rows').allInnerTexts().catch(() => [])).join('\n').replace(/\s+/g, ' ');

/**
 * Mono hidden from one VS Code (S-netfx-mono-hidden, check-net472-tests.mjs's "without Mono" half): every PATH folder that holds a `mono`
 * is replaced by a stand-in folder of links to everything in it except mono* (on Linux mono sits in /usr/bin beside dotnet, git and sh,
 * so dropping the folder would take those too). Only the launch's env gets this PATH (launch.env: VS Code and the processes it starts);
 * the run's own process.env.PATH, the shell and the other side tours keep theirs. The folders are named here (a pure path per run
 * process, as helpers/p8.mjs's browser stand-in) and made by `makeMonoHidden()` in the tour's first step, which then reloads the window.
 * Not on Windows (.NET Framework runs there natively): MONO_HIDDEN is empty and the PATH unchanged.
 */
export const MONO_HIDDEN_ROOT = join(tmpdir(), `shinobi-chain-mono-hidden-${process.pid}`);
const realOr = dir => { try { return realpathSync(dir); } catch { return dir; } };
/** [folder of the PATH, its stand-in] per PATH folder with a mono (one stand-in per real folder: /bin and /usr/bin are one on Arch) */
export const MONO_HIDDEN = (() => {
    if (windows) return [];
    const real = new Map();
    for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
        if (existsSync(join(dir, 'mono')) && !real.has(realOr(dir))) real.set(realOr(dir), join(MONO_HIDDEN_ROOT, String(real.size)));
    }
    return [...real].map(([dir, standIn]) => [dir, standIn]);
})();
/** The PATH of the VS Code without Mono (process.env.PATH with each folder that holds a mono swapped for its stand-in) */
export const monoHiddenPath = () => (process.env.PATH ?? '').split(delimiter)
    .map(dir => MONO_HIDDEN.find(([real]) => real === realOr(dir))?.[1] ?? dir).join(delimiter);
/** Makes the stand-in folders (links to every entry but mono*); deleted when the run ends */
export function makeMonoHidden() {
    for (const [dir, standIn] of MONO_HIDDEN) {
        mkdirSync(standIn, { recursive: true });
        for (const name of readdirSync(dir)) {
            if (/^mono/i.test(name) || existsSync(join(standIn, name))) continue;
            try { symlinkSync(join(dir, name), join(standIn, name)); } catch { /* a name that cannot be linked: not a command */ }
        }
    }
    process.once('exit', () => rmSync(MONO_HIDDEN_ROOT, { recursive: true, force: true }));
}
/** The folders of `path` that hold a mono (none, once hidden) */
export const monoFoldersIn = path => path.split(delimiter).filter(dir => dir && existsSync(join(dir, 'mono')));
