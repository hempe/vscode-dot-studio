// docs/manual-testing.md, "Refactorings in the editor": Pull Members Up on src/__fixtures__/refactorings (Zoo.Core: Animal, IPet, Dog,
// Cat, Puppy, Tree : Plant). Ctrl+. on a member or the class name lists "Pull members up..." (not on a class without a base type in the
// source, nor on one whose base class is the framework's); the form lists the targets nearest first; a member that uses a private field
// that stays warns and "Pull it up too" takes the field; the members land in the base class's file, saved, the field protected; an
// interface target gets the signature and the class keeps its code; abstract makes the base class abstract and the class keeps an
// override; CS0534 (another derived class lacks the member) is a dialog and nothing changes; Esc and Cancel change nothing; it builds.
// Needs the C# extension (csharp: true).
import { launch, openSolutionExplorer, settle, check, part } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, read, snapshot, changedSince, waitForText, cursorOnName, codeActions, codeActionsOnce, runCodeAction,
    refactorForm, formClosed, notificationText, expectedFailure, memberBox, setBox, escAndCancel, refusalDialog, toastText, build,
} from './lib-refactor.mjs';

const ws = prepareRefactorings();
const PULL = /^Pull members up\.\.\./;
const HEADING = /Pull Members Up/;
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('offered', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public void Bark()', 'Bark');
        let items = await codeActions(win, PULL, 15);
        check('Ctrl+. on a member (Dog.Bark) lists "Pull members up..."', items.some(item => PULL.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Dog.cs', 'public class Dog', 'Dog');
        items = await codeActions(win, PULL, 4);
        check('Ctrl+. on the class name (Dog) lists it', items.some(item => PULL.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Loner.cs', 'public class Loner', 'Loner');
        items = await codeActionsOnce(win);
        check('not on a class without a base class or interface (Loner)', items.length > 0 && !items.some(item => PULL.test(item)), JSON.stringify(items));
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Loner.cs', 'public class ZooError', 'ZooError');
        items = await codeActionsOnce(win);
        check('not on a class whose base class is not in the source (ZooError : Exception)', items.length > 0 && !items.some(item => PULL.test(item)), JSON.stringify(items));
    });

    const openOn = async (path, needle, name) => {
        await cursorOnName(win, ws, path, needle, name);
        await runCodeAction(win, PULL);
        return refactorForm(win, HEADING);
    };

    await part('targets and cancel', async () => {
        const frame = await openOn('Zoo.Core/Animals/Puppy.cs', 'public class Puppy', 'Puppy');
        const options = (await frame.locator('#rf-target option').allInnerTexts()).map(text => text.trim());
        check('the targets nearest first: Dog, Animal, then the interfaces', /^Dog \(class/.test(options[0] ?? '') && /^Animal \(class/.test(options[1] ?? '')
            && options.slice(2).some(option => /^IPet \(interface/.test(option)), JSON.stringify(options));
        check('a target names its file and project', options.some(option => /Dog\.cs \(Zoo\.Core\b/.test(option)), JSON.stringify(options));
        await frame.locator('h1').click();
        await win.keyboard.press('Escape');
        await formClosed(win, HEADING);
        await escAndCancel(win, ws, HEADING, () => openOn('Zoo.Core/Animals/Puppy.cs', 'public class Puppy', 'Puppy'), 'Pull Members Up');
    });

    await part('already there', async () => {
        // Puppy.Fetch hides Dog.Fetch: Dog already has it
        const before = snapshot(ws);
        const frame = await openOn('Zoo.Core/Animals/Puppy.cs', 'public new void Fetch()', 'Fetch');
        const box = memberBox(frame, 'Fetch');
        check('the member under the cursor is checked (Fetch)', await box.isChecked().catch(() => false) || await box.isDisabled().catch(() => false));
        let refused = '';
        if (await box.isDisabled()) {
            refused = await frame.locator('.member').filter({ hasText: 'Fetch' }).innerText();
            await frame.getByRole('button', { name: 'Cancel', exact: true }).dispatchEvent('click');
        } else {
            await setBox(memberBox(frame, 'Wag'), false);
            await frame.getByRole('button', { name: 'Pull up', exact: true }).dispatchEvent('click');
            refused = await notificationText(win, /Pull members up failed/, 60);
        }
        check('a member the target already has is refused (an error, the form closes)', !!refused, refused);
        // KNOWN BUG (2026-12-13): the server's reason ("Dog already has 'void Fetch()'.", an exception in the handler) does not reach the
        // user; the error says "Pull members up failed: The language server gave no edits." Expected to fail until the reason is passed on.
        expectedFailure('the error names the member the target already has', /already has/.test(refused), refused);
        await win.waitForTimeout(1000);
        check('the refusal changes nothing', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
    });

    await part('field that stays', async () => {
        const frame = await openOn('Zoo.Core/Animals/Dog.cs', 'public void Bark()', 'Bark');
        check('the member under the cursor is checked (Bark)', await memberBox(frame, 'Bark()').isChecked());
        const notice = frame.locator('.notice[role=alert]');
        const text = await notice.innerText().catch(() => '');
        check('a member that uses a private field that stays warns', /_barks/.test(text), text);
        check('Pull up is off while the warning stands', await frame.getByRole('button', { name: 'Pull up', exact: true }).isDisabled());
        await notice.getByRole('button', { name: /Pull (it|them) up too/ }).dispatchEvent('click');
        check('"Pull it up too" checks the field', await memberBox(frame, '_barks').isChecked());
        await frame.getByRole('button', { name: 'Pull up', exact: true }).dispatchEvent('click');
        const animal = await waitForText(win, ws, 'Zoo.Core/Animals/Animal.cs', /Bark\(\)/, 60);
        check('Bark moves to Animal in its own file (saved)', /public void Bark\(\) => _barks\+\+;/.test(animal), animal);
        check('the field Dog still uses becomes protected', /protected int _barks;/.test(animal), animal);
        const dog = read(ws, 'Zoo.Core/Animals/Dog.cs');
        check('Dog no longer has Bark nor the field, keeps Barks', !/void Bark\(\)/.test(dog) && !/int _barks/.test(dog) && /Barks => _barks/.test(dog), dog);
    });

    await part('interface', async () => {
        const frame = await openOn('Zoo.Core/Animals/Dog.cs', 'public void Fetch()', 'Fetch');
        const values = await frame.locator('#rf-target option').evaluateAll(list => list.map(option => ({ value: option.value, text: option.textContent })));
        const ipet = values.find(option => /^IPet/.test(option.text));
        if (!ipet) throw new Error(`no IPet target: ${JSON.stringify(values)}`);
        await frame.locator('#rf-target').selectOption(ipet.value);
        await win.waitForTimeout(500);
        await frame.getByRole('button', { name: 'Pull up', exact: true }).dispatchEvent('click');
        const pet = await waitForText(win, ws, 'Zoo.Core/Animals/IPet.cs', /Fetch/, 60);
        check('the interface gets the signature', /void Fetch\(\);/.test(pet), pet);
        check('the class keeps its code', /public void Fetch\(\) \{ \}/.test(read(ws, 'Zoo.Core/Animals/Dog.cs')), read(ws, 'Zoo.Core/Animals/Dog.cs'));
    });

    await part('abstract CS0534', async () => {
        // Dog derives from Animal too and has no Sound: abstract Sound in Animal would not compile
        const before = snapshot(ws);
        const frame = await openOn('Zoo.Core/Animals/Cat.cs', 'public string Sound()', 'Sound');
        await setBox(frame.locator('.member').filter({ hasText: 'Sound' }).locator('label.extra input'), true);
        const notice = await frame.locator('.notice[role=status]').innerText().catch(() => '');
        check('abstract warns that Animal becomes abstract', /Animal becomes abstract/.test(notice), notice);
        await frame.getByRole('button', { name: 'Pull up', exact: true }).dispatchEvent('click');
        const dialog = await refusalDialog(win);
        check('another derived class without the member: a dialog with CS0534', /CS0534/.test(dialog), dialog);
        await win.waitForTimeout(1000);
        check('and nothing changes', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
    });

    await part('abstract', async () => {
        const frame = await openOn('Zoo.Core/Plants/Tree.cs', 'public int Height()', 'Height');
        await setBox(frame.locator('.member').filter({ hasText: 'Height' }).locator('label.extra input'), true);
        await frame.getByRole('button', { name: 'Pull up', exact: true }).dispatchEvent('click');
        const plant = await waitForText(win, ws, 'Zoo.Core/Plants/Plant.cs', /Height/, 60);
        check('the base class declares the member abstract and becomes abstract', /public abstract class Plant/.test(plant) && /public abstract int Height\(\);/.test(plant), plant);
        const treeText = read(ws, 'Zoo.Core/Plants/Tree.cs');
        check('the class keeps an override', /public override int Height\(\) => 10;/.test(treeText), treeText);
    });

    await part('builds', async () => {
        const result = build(ws);
        check('the solution builds after the pulls', result.ok, result.output);
    });
} finally {
    await app.close();
}
