// docs/manual-testing.md, "Refactorings in the editor": Convert Abstract Class <-> Interface on src/__fixtures__/refactorings (Shape with
// Square beside it and Circle in its own file; Counter with a field; Greeter with a member that has a body). Ctrl+. on the abstract
// class lists "Convert abstract class to interface..."; the form lists the derived classes, Convert makes it an interface and they lose
// override; on the interface "Convert interface to abstract class..." gives them override back; a class with a field is refused with the
// reason; members with a body need the default interface members checkbox; Esc and Cancel change nothing; it builds.
// Needs the C# extension (csharp: true).
import { launch, openSolutionExplorer, settle, check, part } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, read, snapshot, changedSince, waitForText, cursorOnName, codeActions, runCodeAction, refactorForm,
    findFormNow, setBox, escAndCancel, toastText, build,
} from './lib-refactor.mjs';

const ws = prepareRefactorings();
const TO_INTERFACE = /^Convert abstract class to interface\.\.\./;
const TO_CLASS = /^Convert interface to abstract class\.\.\./;
const SHAPE = 'Zoo.Core/Shapes/Shape.cs';
const CIRCLE = 'Zoo.Core/Shapes/Circle.cs';
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    const openOn = async (path, needle, name, entry, heading) => {
        await cursorOnName(win, ws, path, needle, name);
        await runCodeAction(win, entry, 15);
        return refactorForm(win, heading);
    };
    const convert = frame => frame.getByRole('button', { name: 'Convert', exact: true });

    await part('to interface', async () => {
        await cursorOnName(win, ws, SHAPE, 'public abstract class Shape', 'Shape');
        const items = await codeActions(win, TO_INTERFACE, 15);
        check('Ctrl+. on the abstract class lists "Convert abstract class to interface..."', items.some(item => TO_INTERFACE.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        const open = () => openOn(SHAPE, 'public abstract class Shape', 'Shape', TO_INTERFACE, /Convert to Interface/);
        await escAndCancel(win, ws, /Convert to Interface/, open, 'Convert to Interface');
        const frame = await open();
        const classes = (await frame.locator('li strong').allInnerTexts()).map(text => text.trim());
        check('the form lists the derived classes (Square, Circle)', classes.includes('Square') && classes.includes('Circle'), JSON.stringify(classes));
        await convert(frame).dispatchEvent('click');
        const shape = await waitForText(win, ws, SHAPE, /interface Shape/, 60);
        check('Shape becomes an interface', /public interface Shape/.test(shape) && /double Area\(\);/.test(shape) && !/abstract/.test(shape), shape);
        check('Square (same file) loses override', /public double Area\(\) => 1;/.test(shape), shape);
        // Circle.cs is written after Shape.cs (the edit's files one by one; a single read failed on Windows in run 49852381913)
        const circle = await waitForText(win, ws, CIRCLE, /public double Area\(\) => 3\.14;/, 20);
        check('Circle (another file) loses override', /public double Area\(\) => 3\.14;/.test(circle) && !/override/.test(circle), circle);
    });

    await part('to abstract class', async () => {
        const frame = await openOn(SHAPE, 'public interface Shape', 'Shape', TO_CLASS, /Convert to Abstract Class/);
        await convert(frame).dispatchEvent('click');
        const shape = await waitForText(win, ws, SHAPE, /abstract class Shape/, 60);
        check('Shape is an abstract class again', /public abstract class Shape/.test(shape) && /public abstract double Area\(\);/.test(shape), shape);
        // The edit's files are written one by one: Circle.cs may come after Shape.cs
        const circle = await waitForText(win, ws, CIRCLE, /override double Area\(\) => 3\.14;/, 20);
        check('the implementers get override', /public override double Area\(\) => 1;/.test(shape) && /public override double Area\(\) => 3\.14;/.test(circle), `${shape}\n${circle}`);
        check('and name the class first in their base list', /class Circle : Shape\b/.test(circle), circle);
    });

    await part('refused', async () => {
        const before = snapshot(ws);
        await cursorOnName(win, ws, 'Zoo.Core/Shapes/Counter.cs', 'public abstract class Counter', 'Counter');
        await runCodeAction(win, TO_INTERFACE, 10);
        const reason = await toastText(win, /field/, 30);
        check('a class with a field is refused with the reason', /Counter: '[^']*_count' is a field; an interface has no state/.test(reason), reason);
        check('no form opens', !await findFormNow(win, /Convert to Interface/));
        check('and nothing changes', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
    });

    await part('members with a body', async () => {
        const frame = await openOn('Zoo.Core/Shapes/Greeter.cs', 'public abstract class Greeter', 'Greeter', TO_INTERFACE, /Convert to Interface/);
        const option = frame.locator('label.target').filter({ hasText: 'Keep them as default interface members' });
        check('the form shows the members with a body', /Hello/.test(await option.innerText().catch(() => '')), await option.innerText().catch(() => ''));
        check('Convert is off until the checkbox is on', await convert(frame).isDisabled());
        await setBox(option.locator('input'), true);
        await convert(frame).dispatchEvent('click');
        const greeter = await waitForText(win, ws, 'Zoo.Core/Shapes/Greeter.cs', /interface Greeter/, 60);
        check('Greeter becomes an interface with a default member', /public interface Greeter/.test(greeter) && /string Hello\(\) => "Hi " \+ Name\(\);/.test(greeter), greeter);
        check('EnglishGreeter loses override', /public string Name\(\) => "Ann";/.test(greeter), greeter);
    });

    await part('builds', async () => {
        const result = build(ws);
        check('the solution builds after the conversions', result.ok, result.output);
    });
} finally {
    await app.close();
}
