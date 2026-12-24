// docs/manual-testing.md, "Refactorings in the editor": Pull Members Up and Use Base Type Where Possible beyond the small cases of
// check-refactor-pull-up.mjs and check-refactor-use-base-type.mjs:
// - usings: Parrot.Speak (src/__fixtures__/refactorings/Zoo.Core/Birds) uses StringBuilder, and Bird.cs has no `using System.Text;`:
//   after Pull up, Bird.cs has the using and the solution builds;
// - a base class from a NuGet package (Newtonsoft.Json's JsonConverter, the package added to Zoo.Core by the check): a class with only
//   that base class gets no "Pull members up..."; one that also implements ITagged gets it, and the targets list only ITagged;
// - the Contoso sample (the screenshots' solution, a real one with seven projects): Use Base Type Where Possible on BulkDiscount (Product, which the
//   entry names, has no base type to offer) counts as many places for IDiscount as the copy declares parameters, locals and fields of
//   BulkDiscount (a file of the check adds some to Shop.Core), and the extension host answers a command of ours (Show Error List) at
//   once while the form is being counted.
// Needs the C# extension (csharp: true) and Newtonsoft.Json 13.0.3 from nuget.org (or the package cache).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part, prepareWorkspace, findFrame } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, read, waitForText, cursorOnName, codeActions, codeActionsOnce, runCodeAction, refactorForm,
    memberBox, clickClosing, build,
} from './lib-refactor.mjs';
import { execFileSync } from 'node:child_process';

const PULL = /^Pull members up\.\.\./;
const USE = /^Use base type where possible\.\.\./;

const zooCore = readFileSync(join(import.meta.dirname, '../../../src/__fixtures__/refactorings/Zoo.Core/Zoo.Core.csproj'), 'utf8')
    .replace('</Project>', '  <ItemGroup>\n    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />\n  </ItemGroup>\n\n</Project>');
const converter = name => [
    `public class ${name}`, '{',
    '    public override bool CanConvert(Type objectType) => objectType == typeof(string);',
    '    public override object? ReadJson(JsonReader reader, Type objectType, object? existingValue, JsonSerializer serializer) => reader.Value;',
    '    public override void WriteJson(JsonWriter writer, object? value, JsonSerializer serializer) => writer.WriteValue(value);',
    '    public void Mark() { }', '}',
].join('\n');

await part('usings and a NuGet base class', async () => {
    const ws = prepareRefactorings({}, {
        'Zoo.Core/Zoo.Core.csproj': zooCore,
        'Zoo.Core/Json/Converters.cs': ['using Newtonsoft.Json;', 'using Zoo.Animals;', '', 'namespace Zoo.Json;', '',
            converter('PlainConverter : JsonConverter'), '', converter('TaggedConverter : JsonConverter, ITagged'), ''].join('\n'),
    });
    const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('the C# language server loaded the solution', await waitForCSharp(ws, win));

        await part('using added', async () => {
            await cursorOnName(win, ws, 'Zoo.Core/Birds/Parrot.cs', 'public string Speak(int times)', 'Speak');
            await runCodeAction(win, PULL, 15);
            const frame = await refactorForm(win, /Pull Members Up/);
            const targets = (await frame.locator('#rf-target option').allInnerTexts()).map(text => text.trim());
            check('Parrot.Speak can go to Bird', /^Bird \(class/.test(targets[0] ?? ''), JSON.stringify(targets));
            check('Speak is checked', await memberBox(frame, 'Speak').isChecked());
            await clickClosing(frame.getByRole('button', { name: 'Pull up', exact: true }));
            const bird = await waitForText(win, ws, 'Zoo.Core/Birds/Bird.cs', /Speak/, 60);
            check('Speak lands in Bird.cs', /public string Speak\(int times\)/.test(bird), bird);
            check('with the using it needs (System.Text), which Bird.cs did not have', /^using System\.Text;/m.test(bird), bird);
            const parrot = await waitForText(win, ws, 'Zoo.Core/Birds/Parrot.cs', { test: text => !/string Speak\(/.test(text) }, 20);
            check('Parrot no longer has it', !/string Speak\(/.test(parrot), parrot);
            const result = build(ws);
            check('the solution builds', result.ok, result.output);
        });

        await part('NuGet base class', async () => {
            const path = 'Zoo.Core/Json/Converters.cs';
            // a class whose only base type comes from a package: nothing to pull up into
            await cursorOnName(win, ws, path, 'public class PlainConverter', 'PlainConverter');
            // ask after an entry that is there, so the server is ready (its own refactorings on a class)
            await codeActions(win, /^Extract (interface|base class)\.\.\./, 15);
            await win.keyboard.press('Escape');
            const plain = await codeActionsOnce(win);
            check('no "Pull members up..." on a class whose only base is a NuGet class (PlainConverter : JsonConverter)', plain.length > 0 && !plain.some(item => PULL.test(item)), JSON.stringify(plain));
            await cursorOnName(win, ws, path, 'public class TaggedConverter', 'TaggedConverter');
            await runCodeAction(win, PULL, 15);
            const frame = await refactorForm(win, /Pull Members Up/);
            const targets = (await frame.locator('#rf-target option').allInnerTexts()).map(text => text.trim());
            check('TaggedConverter : JsonConverter, ITagged: the targets list ITagged', targets.some(text => /^ITagged \(interface/.test(text)), JSON.stringify(targets));
            check('and not JsonConverter (from the package)', !targets.some(text => /JsonConverter/.test(text)), JSON.stringify(targets));
            await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
        });
    } finally {
        await app.close();
    }
});

await part('Contoso: Use Base Type', async () => {
    // Shop.Core gets places that declare BulkDiscount and use only IDiscount's members: two parameters of public methods, a local and a field
    const ws = prepareWorkspace({}, {
        'src/Shop.Core/Pricing/Checkout.cs': [
            'namespace Shop.Core.Pricing;', '',
            'public class Checkout', '{',
            '    private readonly BulkDiscount _bulk = new BulkDiscount();', '',
            '    public decimal First(BulkDiscount discount, decimal total) => discount.Amount(total, 10);', '',
            '    public decimal Second(BulkDiscount discount) => discount.Amount(100m, 10) + _bulk.Amount(100m, 10);', '',
            '    internal decimal Third()', '    {',
            '        BulkDiscount local = new BulkDiscount();',
            '        return local.Amount(50m, 20);',
            '    }', '}', '',
        ].join('\n'),
    });
    execFileSync('dotnet', ['restore', 'Contoso.slnx', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });
    // The declarations of BulkDiscount in the copy's C# files (a parameter, a local or a field: the type followed by a name)
    const declarations = [];
    const walk = dir => {
        for (const entry of readdirSync(dir)) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) { if (!['bin', 'obj'].includes(entry)) walk(full); }
            else if (entry.endsWith('.cs')) for (const match of readFileSync(full, 'utf8').matchAll(/\bBulkDiscount\s+(_?\w+)\s*[,)=;]/g)) declarations.push(`${entry}: ${match[0]}`);
        }
    };
    walk(ws.folder);
    const publicParameters = declarations.filter(text => /discount\s*[,)]/.test(text)).length;
    console.log(`      declarations of BulkDiscount: ${JSON.stringify(declarations)}`);

    const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('the C# language server loaded the solution', await waitForCSharp(ws, win));
        await cursorOnName(win, ws, 'src/Shop.Core/Pricing/Discounts/BulkDiscount.cs', 'public class BulkDiscount', 'BulkDiscount');
        await runCodeAction(win, USE, 15);
        // Right away, while the form counts: a command of ours runs (the extension host is not blocked)
        const started = Date.now();
        await win.keyboard.press('Control+Shift+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('Show Error List');
        await win.locator('.quick-input-list .monaco-list-row', { hasText: 'Show Error List' }).first().waitFor({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Enter');
        const list = await findFrame(win, /\d+ Errors?/, 30);
        const answered = (Date.now() - started) / 1000;
        check('Show Error List opens within 10 s while Use Base Type counts', !!list && answered < 10, `${answered.toFixed(1)} s`);
        const frame = await refactorForm(win, /Use Base Type/);
        const target = frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: /^IDiscount \(/ }) });
        const text = (await target.innerText().catch(() => '')).replace(/\s+/g, ' ');
        console.log(`      IDiscount: ${text}`);
        const places = Number(/(\d+) places?/.exec(text)?.[1] ?? -1);
        const inPublic = Number(/(\d+) in the parameters of public methods/.exec(text)?.[1] ?? 0);
        check(`IDiscount counts the ${declarations.length} declarations of BulkDiscount`, places === declarations.length, text);
        check(`${publicParameters} of them in the parameters of public methods`, inPublic === publicParameters, text);
        await clickClosing(frame.getByRole('button', { name: 'Cancel', exact: true }));
        check('Cancel changes nothing', read(ws, 'src/Shop.Core/Pricing/Checkout.cs').includes('First(BulkDiscount discount'));
    } finally {
        await app.close();
    }
});
