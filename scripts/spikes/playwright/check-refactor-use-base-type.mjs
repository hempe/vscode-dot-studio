// docs/manual-testing.md, "Refactorings in the editor": Use Base Type Where Possible, and Extract Interface / Extract Superclass with
// "Use ... instead of ... where possible", on src/__fixtures__/refactorings (Keeper takes a Dog and a Cat in several ways). Ctrl+. on
// Dog lists "Use base type where possible..."; the form gives each target its count (a target with none is off); Use writes Animal
// where only Animal's members are used, keeps Dog where Bark is used, the value is returned or passed on, and says how many places;
// Extract interface (choose members)... writes the interface (and the log names the assembly of ours that answered), with the option
// on the uses follow; the same for Extract superclass; Esc and Cancel change nothing; it builds. Needs the C# extension (csharp: true).
import { launch, openSolutionExplorer, settle, check, part } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, read, waitForText, cursorOnName, codeActions, runCodeAction, refactorForm, setBox, escAndCancel,
    toastText, build, logText,
} from './lib-refactor.mjs';

const ws = prepareRefactorings();
const USE = /^Use base type where possible\.\.\./;
const KEEPER = 'Zoo.Core/Keepers/Keeper.cs';
// debug: the log shows the requests to the language server with the assembly they went to
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic', '--log=shinobi.dotnet-studio:debug'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    const openUse = async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
        await runCodeAction(win, USE, 15);
        return refactorForm(win, /Use Base Type/);
    };
    const target = (frame, name) => frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: new RegExp(`^${name} \\(`) }) });

    await part('use base type', async () => {
        let frame = await openUse();
        const texts = Object.fromEntries(await Promise.all(['Animal', 'IPet', 'ITagged'].map(async name => [name, (await target(frame, name).innerText().catch(() => '')).replace(/\s+/g, ' ')])));
        check('Animal: "1 place, 1 in the parameters of public methods"', /1 place, 1 in the parameters of public methods/.test(texts.Animal), JSON.stringify(texts));
        check('IPet (it has Name) counts the same place', /1 place/.test(texts.IPet), JSON.stringify(texts));
        check('ITagged (no members) has nothing to change and is off', /nothing to change/.test(texts.ITagged) && await target(frame, 'ITagged').locator('input').isDisabled(), JSON.stringify(texts));
        await frame.getByRole('button', { name: 'Cancel', exact: true }).dispatchEvent('click');
        await win.waitForTimeout(1000);
        await escAndCancel(win, ws, /Use Base Type/, openUse, 'Use Base Type');

        frame = await openUse();
        await target(frame, 'Animal').locator('input').dispatchEvent('click');
        await frame.getByRole('button', { name: 'Use', exact: true }).dispatchEvent('click');
        const summary = await toastText(win, /is used instead of/, 60);
        check('the summary: "Animal is used instead of Dog in 1 place"', /Animal is used instead of Dog in 1 place/.test(summary), summary);
        const keeper = await waitForText(win, ws, KEEPER, /Greet\(Animal/, 30);
        check('a parameter that only uses Animal\'s members names Animal', /public void Greet\(Animal dog\)/.test(keeper), keeper);
        check('Bark (only Dog has it) keeps Dog', /public void Train\(Dog dog\)/.test(keeper), keeper);
        check('a returned value and one passed on to something that needs Dog keep it', /public Dog Pick\(Dog dog\)/.test(keeper) && /public void Hand\(Dog dog\)/.test(keeper), keeper);
    });

    await part('extract interface', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Cat.cs', 'public class Cat', 'Cat');
        const items = await codeActions(win, /^Extract interface \(choose members\)\.\.\./, 10);
        check('Ctrl+. on a class lists "Extract interface (choose members)..."', items.some(item => /^Extract interface \(choose members\)/.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        await runCodeAction(win, /^Extract interface \(choose members\)\.\.\./);
        const frame = await refactorForm(win, /Extract Interface/);
        check('the name is proposed (ICat)', await frame.locator('#rf-name').inputValue() === 'ICat', await frame.locator('#rf-name').inputValue());
        const option = frame.locator('label.target').filter({ hasText: 'Use ICat instead of Cat where possible' }).locator('input');
        check('the checkbox "Use ICat instead of Cat where possible" is there, off', await option.count() === 1 && !await option.isChecked());
        await setBox(option, true);
        await frame.getByRole('button', { name: 'Extract', exact: true }).dispatchEvent('click');
        const icat = await waitForText(win, ws, 'Zoo.Core/Animals/ICat.cs', /interface ICat/, 60);
        check('the interface is written to ICat.cs', /public interface ICat/.test(icat) && /string Sound\(\);/.test(icat), icat);
        // The files of the edit are written one by one: Cat.cs may come after ICat.cs (read at once, it failed on Windows in run 49850736107)
        const cat = await waitForText(win, ws, 'Zoo.Core/Animals/Cat.cs', /class Cat : Animal, ICat/, 20);
        check('Cat implements it', /class Cat : Animal, ICat/.test(cat), cat);
        const keeper = await waitForText(win, ws, KEEPER, /Listen\(ICat/, 20);
        check('with the option on, the uses follow (Listen(ICat cat))', /public void Listen\(ICat cat\)/.test(keeper), keeper);
        const summary = await toastText(win, /ICat is used instead of Cat/, 10);
        check('and the summary shows', !!summary, summary);
        // which of our assemblies answered: the requests name it (roslyn-5.13 for Roslyn 5.13 and later, the other for older servers)
        const requests = logText(ws, 'Shinobi .NET Studio').split('\n').filter(line => /ExtractInterfaceHandler/.test(line) && /assemblyFilePath/.test(line));
        const assembly = /"assemblyFilePath":"([^"]+)"/.exec(requests.at(-1) ?? '')?.[1] ?? '';
        check('the log (debug) names the assembly the request went to', /Shinobi\.Refactorings\.dll$/.test(assembly), JSON.stringify(requests.slice(-2)));
        console.log(`      assembly: ${assembly}`);
    });

    await part('extract superclass', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
        await runCodeAction(win, /^Extract superclass \(choose members\)\.\.\./);
        const frame = await refactorForm(win, /Extract Superclass/);
        const name = await frame.locator('#rf-name').inputValue();
        const option = frame.locator('label.target').filter({ hasText: `Use ${name} instead of Dog where possible` }).locator('input');
        check('Extract superclass has the checkbox too, off', await option.count() === 1 && !await option.isChecked(), name);
        await setBox(option, true);
        // no member is checked at the start: Select all
        await frame.getByRole('button', { name: 'Select all', exact: true }).dispatchEvent('click');
        const state = `Extract ${await frame.getByRole('button', { name: 'Extract', exact: true }).isDisabled() ? 'off' : 'on'}; ${(await frame.locator('.notice').allInnerTexts()).join(' | ')}; ${(await frame.locator('form.rf').innerText()).replace(/\s+/g, ' ').slice(0, 600)}`;
        await frame.getByRole('button', { name: 'Extract', exact: true }).dispatchEvent('click');
        const base = await waitForText(win, ws, `Zoo.Core/Animals/${name}.cs`, new RegExp(`class ${name}`), 60);
        check(`the superclass is written to ${name}.cs with Bark`, /void Bark\(\)/.test(base), base || state);
        const keeper = await waitForText(win, ws, KEEPER, new RegExp(`Train\\(${name}`), 20);
        check(`with the option on, Train(Dog) uses ${name}`, new RegExp(`public void Train\\(${name} dog\\)`).test(keeper), keeper);
        check('the returned value keeps Dog', /public Dog Pick\(Dog dog\)/.test(keeper), keeper);
    });

    await part('builds', async () => {
        const result = build(ws);
        check('the solution builds after the changes', result.ok, result.output);
    });
} finally {
    await app.close();
}
