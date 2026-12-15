// docs/manual-testing.md, "Refactorings in the editor": Push Members Down on src/__fixtures__/refactorings (Vehicle in Zoo.Core with Car
// beside it and Truck in Zoo.App; Garage in Zoo.App calls Wash through Vehicle). Ctrl+. on the class name or a member lists "Push members
// down..." (not on a class without derived classes); the form lists the derived classes (all checked), the member under the cursor, the
// abstract option and a preview; a member used by one that stays warns and "Push it down too" checks the user; pushing to Car only copies
// the methods there, the private field they use becomes protected; the abstract option makes the class abstract with overrides in the
// chosen classes, CS0534 when one is left out, CS1061 for a call through the base type (dialogs, nothing changes); Esc and Cancel
// change nothing; it builds. Needs the C# extension (csharp: true).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part } from './lib.mjs';
import {
    prepareRefactorings, waitForCSharp, read, snapshot, changedSince, waitForText, cursorOnName, codeActions, codeActionsOnce, runCodeAction,
    refactorForm, memberBox, setBox, escAndCancel, refusalDialog, build, expectedFailure,
} from './lib-refactor.mjs';

const ws = prepareRefactorings();
const PUSH = /^Push members down\.\.\./;
const HEADING = /Push Members Down/;
const VEHICLE = 'Zoo.Core/Vehicles/Vehicle.cs';
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    const openOn = async (needle, name, path = VEHICLE) => {
        await cursorOnName(win, ws, path, needle, name);
        await runCodeAction(win, PUSH);
        return refactorForm(win, HEADING);
    };
    const derivedBox = (frame, name) => frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: new RegExp(`^${name}$`) }) }).locator('input[type=checkbox]');
    const abstractOption = frame => frame.locator('label.target').filter({ hasText: 'Leave an abstract declaration' }).locator('input[type=checkbox]');
    const pushButton = frame => frame.getByRole('button', { name: 'Push down', exact: true });

    await part('offered', async () => {
        await cursorOnName(win, ws, VEHICLE, 'public class Vehicle', 'Vehicle');
        let items = await codeActions(win, PUSH, 15);
        check('Ctrl+. on the class name (Vehicle) lists "Push members down..."', items.some(item => PUSH.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        await cursorOnName(win, ws, VEHICLE, 'public void Honk()', 'Honk');
        items = await codeActions(win, PUSH, 4);
        check('Ctrl+. on a member (Honk) lists it', items.some(item => PUSH.test(item)), JSON.stringify(items));
        await win.keyboard.press('Escape');
        await cursorOnName(win, ws, 'Zoo.Core/Vehicles/Car.cs', 'public class Car', 'Car');
        items = await codeActionsOnce(win);
        check('not on a class without derived classes (Car)', items.length > 0 && !items.some(item => PUSH.test(item)), JSON.stringify(items));
    });

    await part('form', async () => {
        const frame = await openOn('public void Honk()', 'Honk');
        const derived = (await frame.locator('label.target .what').allInnerTexts()).map(text => text.trim());
        check('the form lists the derived classes Car and Truck', derived.includes('Car') && derived.includes('Truck'), JSON.stringify(derived));
        check('both are checked', await derivedBox(frame, 'Car').isChecked() && await derivedBox(frame, 'Truck').isChecked());
        const where = await frame.locator('label.target').filter({ has: frame.locator('.what', { hasText: /^Truck$/ }) }).innerText();
        check('Truck names its file and project (Zoo.App)', /Truck\.cs.*Zoo\.App/s.test(where), where);
        check('the member under the cursor is checked (Honk), the others not', await memberBox(frame, 'Honk').isChecked() && !await memberBox(frame, 'Wash').isChecked());
        check('the option "Leave an abstract declaration"', await abstractOption(frame).count() === 1);
        const preview = await frame.locator('pre').innerText();
        check('a preview shows what Car and Truck get', /Car/.test(preview) && /Honk/.test(preview), preview);
        await frame.getByRole('button', { name: 'Cancel', exact: true }).dispatchEvent('click');
        await win.waitForTimeout(1000);
        await escAndCancel(win, ws, HEADING, () => openOn('public void Honk()', 'Honk'), 'Push Members Down');
    });

    await part('CS1061', async () => {
        // Garage calls vehicle.Wash(): without Wash in Vehicle that does not compile
        const before = snapshot(ws);
        const frame = await openOn('public void Wash()', 'Wash');
        await pushButton(frame).dispatchEvent('click');
        const dialog = await refusalDialog(win);
        check('a call through the base type: a dialog with CS1061', /CS1061/.test(dialog), dialog);
        await win.waitForTimeout(1000);
        check('and nothing changes', changedSince(ws, before).length === 0, JSON.stringify(changedSince(ws, before)));
    });

    await part('used by one that stays', async () => {
        const frame = await openOn('public void Refuel()', 'Refuel');
        const notice = frame.locator('.notice[role=alert]');
        const text = await notice.innerText().catch(() => '');
        check('a member used by one that stays warns (Drive uses Refuel)', /Drive/.test(text), text);
        check('Push down is off while the warning stands', await pushButton(frame).isDisabled());
        await notice.getByRole('button', { name: /Push (it|them) down too/ }).dispatchEvent('click');
        check('"Push it down too" checks Drive', await memberBox(frame, 'Drive').isChecked());
        await setBox(derivedBox(frame, 'Truck'), false);
        await pushButton(frame).dispatchEvent('click');
        const car = await waitForText(win, ws, 'Zoo.Core/Vehicles/Car.cs', /Refuel/, 60);
        check('Car gets Refuel and Drive', /void Refuel\(\)/.test(car) && /void Drive\(\)/.test(car), car);
        const truck = read(ws, 'Zoo.App/Truck.cs');
        check('Truck (not chosen) gets nothing', !/Refuel|Drive/.test(truck), truck);
        const vehicle = read(ws, VEHICLE);
        check('Vehicle loses them and its private field becomes protected', !/void Refuel\(\)/.test(vehicle) && !/void Drive\(\)/.test(vehicle) && /protected int _fuel;/.test(vehicle), vehicle);
    });

    await part('abstract CS0534', async () => {
        const before = snapshot(ws);
        const frame = await openOn('public void Honk()', 'Honk');
        await setBox(abstractOption(frame), true);
        await setBox(derivedBox(frame, 'Truck'), false);
        await pushButton(frame).dispatchEvent('click');
        // KNOWN BUG (2026-12-13, Code - OSS with the Open VSX C# extension and Microsoft's VS Code on CI): Truck, the derived class left out,
        // is in another project (Zoo.App); the abstract Honk is applied (Vehicle abstract, Car with the override) and the solution then fails
        // to build with CS0534 in Truck.cs. Expected: the dialog with CS0534 and no change. Expected to fail until fixed; the files are put back.
        const dialog = await refusalDialog(win, 20);
        expectedFailure('abstract with Truck (another project) left out: a dialog with CS0534', /CS0534/.test(dialog), dialog);
        await win.waitForTimeout(1500);
        const changed = changedSince(ws, before);
        expectedFailure('and nothing changes', changed.length === 0, JSON.stringify(changed));
        for (const path of changed) writeFileSync(join(ws.folder, path), before[path]);
        if (changed.length > 0) await win.waitForTimeout(5000);
    });

    await part('abstract', async () => {
        const frame = await openOn('public void Honk()', 'Honk');
        await setBox(abstractOption(frame), true);
        const preview = await frame.locator('pre').innerText();
        check('the preview shows the abstract declaration and the overrides', /abstract/.test(preview) && /override/.test(preview), preview);
        await pushButton(frame).dispatchEvent('click');
        const vehicle = await waitForText(win, ws, VEHICLE, /abstract/, 60);
        check('Vehicle becomes abstract and keeps an abstract Honk', /public abstract class Vehicle/.test(vehicle) && /public abstract void Honk\(\);/.test(vehicle), vehicle);
        const car = read(ws, 'Zoo.Core/Vehicles/Car.cs');
        const truck = read(ws, 'Zoo.App/Truck.cs');
        check('Car and Truck (another project) get an override', /override void Honk\(\)/.test(car) && /override void Honk\(\)/.test(truck), `${car}\n${truck}`);
    });

    await part('builds', async () => {
        const result = build(ws);
        check('the solution builds after the pushes', result.ok, result.output);
    });
} finally {
    await app.close();
}
