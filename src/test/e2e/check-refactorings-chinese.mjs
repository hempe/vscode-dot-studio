// docs/manual-testing.md, "Refactorings in the editor", with the display language Chinese (the language pack in the test profile and
// --locale=zh-cn, as check-language.mjs): on src/__fixtures__/refactorings
// - Convert Abstract Class <-> Interface: Ctrl+. on the abstract class Shape lists the Chinese "Convert abstract class to interface..."
//   (the extension's t(), not the server's English), on the interface IPrintable the Chinese "Convert interface to abstract class..."; the
//   form's heading, subtitle and buttons are Chinese; Cancel changes nothing;
// - refactorings that cannot load (a copy of the extension without its assemblies, as check-refactorings-unavailable.mjs): the warning
//   shows once in Chinese with the C# extension's version, and its Chinese Report Issue opens a new GitHub issue with that version.
// The expected texts are read from l10n/bundle.l10n.zh-cn.json by their English keys. Needs the C# extension (csharp: true).
import { launch, check, part, chinese, zh } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, cursorOnName, codeActions, runCodeAction, refactorForm, formClosed, clickClosing, snapshot, changedSince,
    extensionWithoutRefactorings, recordOpenedUrls, checkUnavailableWarning,
} from './lib-refactor.mjs';

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// an interface whose implementer has no base class (IPet's Dog derives from Animal: no abstract class can take its place)
const ws = prepareRefactorings({}, {
    'Zoo.Core/Shapes/IPrintable.cs': 'namespace Zoo.Shapes;\n\npublic interface IPrintable\n{\n    string Print();\n}\n\npublic class Page : IPrintable\n{\n    public string Print() => "page";\n}\n',
});
const args = [...await chinese(ws, { csharp: true }), '--password-store=basic'];
const text = async locator => (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

{
    const { app, win } = await launch(ws, { csharp: true, args });
    try {
        check('the C# language server loaded the solution', await waitForCSharp(ws, win));

        await part('convert to interface in Chinese', async () => {
            const entry = new RegExp(`^${escape(zh('Convert abstract class to interface...'))}`);
            await cursorOnName(win, ws, 'Zoo.Core/Shapes/Shape.cs', 'public abstract class Shape', 'Shape');
            const items = await codeActions(win, entry, 15);
            await win.keyboard.press('Escape');
            check(`Ctrl+. on the abstract class lists "${zh('Convert abstract class to interface...')}"`, items.some(item => entry.test(item)), JSON.stringify(items));
            check('and not the English entry', !items.some(item => /^Convert abstract class to interface/.test(item)), JSON.stringify(items));
            const before = snapshot(ws);
            await runCodeAction(win, entry, 10);
            const heading = new RegExp(escape(zh('Convert to Interface')));
            const frame = await refactorForm(win, heading);
            check(`the form's heading is "${zh('Convert to Interface')}"`, await text(frame.locator('h1')) === zh('Convert to Interface'), await text(frame.locator('h1')));
            const subtitle = await text(frame.locator('.subtitle'));
            check(`its subtitle says "Shape ${zh('becomes an interface')}"`, subtitle === `Shape ${zh('becomes an interface')}`, subtitle);
            const buttons = (await frame.locator('.footer button').allInnerTexts()).map(label => label.trim());
            check(`its buttons are "${zh('Cancel')}" and "${zh('Convert')}"`, JSON.stringify(buttons) === JSON.stringify([zh('Cancel'), zh('Convert')]), JSON.stringify(buttons));
            const hint = await text(frame.locator('.hint'));
            check(`its hint is "${zh('Enter converts, Esc cancels')}"`, hint === zh('Enter converts, Esc cancels'), hint);
            check('no English heading or button', !/Convert to Interface|\bCancel\b/.test(await text(frame.locator('form.rf'))), await text(frame.locator('form.rf')));
            await clickClosing(frame.getByRole('button', { name: zh('Cancel'), exact: true }));
            check(`${zh('Cancel')} closes the form`, await formClosed(win, heading));
            await win.waitForTimeout(1000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change within it
            check('and changes nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
        });

        await part('convert to abstract class in Chinese', async () => {
            const entry = new RegExp(`^${escape(zh('Convert interface to abstract class...'))}`);
            await cursorOnName(win, ws, 'Zoo.Core/Shapes/IPrintable.cs', 'public interface IPrintable', 'IPrintable');
            const items = await codeActions(win, entry, 15);
            await win.keyboard.press('Escape');
            check(`Ctrl+. on the interface lists "${zh('Convert interface to abstract class...')}"`, items.some(item => entry.test(item)), JSON.stringify(items));
            await runCodeAction(win, entry, 10);
            const heading = new RegExp(escape(zh('Convert to Abstract Class')));
            const frame = await refactorForm(win, heading);
            check(`the form's heading is "${zh('Convert to Abstract Class')}"`, await text(frame.locator('h1')) === zh('Convert to Abstract Class'), await text(frame.locator('h1')));
            await clickClosing(frame.getByRole('button', { name: zh('Cancel'), exact: true }));
            check(`${zh('Cancel')} closes the form`, await formClosed(win, heading));
        });
    } finally {
        await app.close();
    }
}

{
    // The warning's text with the C# extension's name and version cut off at {0}: what comes before it
    const warning = version => zh('The refactorings of Shinobi .NET Studio cannot run in the language server of {0}, so Ctrl+. shows only the server\'s own. Everything else works; an update of Shinobi .NET Studio will support this version.', version);
    const [start] = warning('\u0000').split('\u0000');
    const extension = extensionWithoutRefactorings(ws);
    const { app, win } = await launch(ws, { csharp: true, extensionPath: extension, args });
    try {
        await recordOpenedUrls(app);
        check('the C# language server loaded the solution (the copy without the assemblies)', await waitForCSharp(ws, win));
        // the same folder and profile as the first start: its editors (Shape.cs, IPrintable.cs) are restored; close them (Ctrl+K W) so the
        // cursor lands in the file Ctrl+P opens
        await win.keyboard.press('Escape');
        await win.keyboard.press('Control+k');
        await win.keyboard.press('w');
        await win.waitForTimeout(1000);
        await part('warning in Chinese', () => checkUnavailableWarning(app, win, ws, { warning: new RegExp(escape(start.trim())), report: zh('Report Issue'), full: warning,
            // the server's own entries are translated by the C# extension (提取接口... = Extract interface...); ours come from the bundle
            serverOwn: /^(提取接口|提取基类)\.\.\./,
            ours: new RegExp(`^(${['Extract superclass (choose members)...', 'Extract class (choose members)...', 'Extract members to partial class...', 'Pull members up...', 'Use base type where possible...'].map(key => escape(zh(key))).join('|')}|Extract superclass|Pull members up)`) }));
    } finally {
        await app.close();
    }
}
